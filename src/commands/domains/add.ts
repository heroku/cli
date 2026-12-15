import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {color, hux} from '@heroku/heroku-cli-util'
import {Args, ux} from '@oclif/core'

import {quote} from '../../lib/config/quote.js'
import waitForDomain from '../../lib/domains/wait-for-domain.js'
import {lazyModuleLoader} from '../../lib/lazy-module-loader.js'
import {isInsufficientScope} from '../../lib/utils/insufficient-scope.js'

interface DomainCreatePayload {
  hostname: string;
  sni_endpoint: null | string;
}

type CertChoice = {
  name: string;
  value: null | string | undefined;
}

export default class DomainsAdd extends Command {
  static args = {
    hostname: Args.string({description: 'unique identifier of the domain or full hostname', required: true}),
  }
  static description = 'add a domain to an app'
  static examples = [`${color.command('heroku domains:add www.example.com')}`]
  static flags = {
    app: flags.app({required: true}),
    cert: flags.string({char: 'c', description: 'the name of the SSL cert you want to use for this domain'}),
    json: flags.boolean({char: 'j', description: 'output in json format'}),
    remote: flags.remote(),
    wait: flags.boolean(),
  }
  certSelect = async (certs: Array<Heroku.SniEndpoint>, inquirer: any) => {
    const nullCertChoice = {
      name: 'No SNI Endpoint',
      value: null,
    }

    const certChoices = certs.map((cert: Heroku.SniEndpoint) => {
      const certName = cert.displayName || cert.name
      const domainsLength = cert.ssl_cert.cert_domains.length

      if (domainsLength) {
        let domainsList = cert.ssl_cert.cert_domains.slice(0, 4).join(', ')

        if (domainsLength > 5) {
          domainsList = `${domainsList} (...and ${domainsLength - 4} more)`
        }

        domainsList = `${certName} -> ${domainsList}`

        return {
          name: domainsList,
          value: cert.name,
        }
      }

      return {
        name: certName,
        value: cert.name,
      }
    })

    return this.promptForCert(nullCertChoice, certChoices, inquirer)
  }

  async promptForCert(nullCertChoice: CertChoice, certChoices: CertChoice[], inquirer: any) {
    const selection: any = await inquirer.prompt([
      {
        choices: [nullCertChoice, ...certChoices],
        message: 'Choose an SNI endpoint to associate with this domain',
        name: 'cert',
        type: 'list',
      },
    ])

    return selection.cert
  }

  async run() {
    const inquirer = await lazyModuleLoader.loadInquirer()

    const {args, flags} = await this.parse(DomainsAdd)
    const {hostname} = args

    const domainCreatePayload: DomainCreatePayload = {
      hostname,
      sni_endpoint: null,
    }

    let certs: Array<Heroku.SniEndpoint> = []

    ux.action.start(`Adding ${color.name(domainCreatePayload.hostname)} to ${color.app(flags.app)}`)
    if (flags.cert) {
      domainCreatePayload.sni_endpoint = flags.cert
    } else {
      const {body: app} = await this.heroku.get<Heroku.App>(`/apps/${flags.app}`)

      if (!app.acm) {
        // The certs only feed the picker when there are several. A token without domains access
        // skips it, so the POST below names the scope it needs.
        try {
          const {body} = await this.heroku.get<Array<Heroku.SniEndpoint>>(`/apps/${flags.app}/sni-endpoints`)

          certs = [...body]
        } catch (error) {
          if (!isInsufficientScope(error)) throw error
        }
      }
    }

    if (certs.length > 1) {
      ux.action.stop('resolving SNI endpoint')
      const certSelection = await this.certSelect(certs, inquirer)

      if (certSelection) {
        domainCreatePayload.sni_endpoint = certSelection
      }

      ux.action.start(`Adding ${color.name(domainCreatePayload.hostname)} to ${color.app(flags.app)}`)
    }

    try {
      const {body: domain} = await this.heroku.post<Heroku.Domain>(`/apps/${flags.app}/domains`, {
        body: domainCreatePayload,
      })

      if (flags.json) {
        hux.styledJSON(domain)
      } else {
        ux.stdout(`Configure your app's DNS provider to point to the DNS Target ${color.name(domain.cname || '')}.
    For help, see ${color.info('https://devcenter.heroku.com/articles/custom-domains')}`)
        if (domain.status !== 'none') {
          if (flags.wait) {
            await waitForDomain(flags.app, this.heroku, domain)
          } else {
            ux.stdout('')
            ux.stdout(`The domain ${color.name(hostname)} has been enqueued for addition`)
            const command = `heroku domains:wait ${quote(hostname)}`
            ux.stdout(`Run ${color.code(command)} to wait for completion`)
          }
        }
      }

      ux.action.stop()
    } catch (error: unknown) {
      ux.action.stop(color.red('!'))
      ux.error(error as Error)
    }
  }
}
