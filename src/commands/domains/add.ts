import type {Domain, SniEndpoint} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color} from '@heroku/heroku-cli-util'
import {appExtensions, domainExtensions} from '@heroku/sdk/extensions/platform'
import {App} from '@heroku/types/3.sdk'
import {Args, ux} from '@oclif/core'

import {quote} from '../../lib/config/quote.js'
import {lazyModuleLoader} from '../../lib/lazy-module-loader.js'
import {createSDK} from '../../lib/sdk.js'

type CertChoice = {
  name: string;
  value: null | string | undefined;
}

export default class DomainsAdd extends Command {
  static args = {
    hostname: Args.string({description: 'unique identifier of the domain or full hostname', required: true}),
  }
  static description = 'add a domain to an app'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku domains:add www.example.com'),
    color.command('heroku domains:add www.example.com --cert my-cert --wait --json'),
    color.command('heroku domains:add www.example.com --no-cert --json'),
  ]
  static flags = {
    app: flags.app({required: true}),
    cert: flags.string({
      char: 'c',
      description: 'the name of the SSL cert you want to use for this domain. With --json, --cert or --no-cert is required when the app has more than one SNI endpoint and ACM is off',
      exclusive: ['no-cert'],
    }),
    'no-cert': flags.boolean({
      description: 'add the domain without an SNI endpoint, without prompting',
      exclusive: ['cert'],
    }),
    remote: flags.remote(),
    wait: flags.boolean(),
  }
  certSelect = async (certs: Array<SniEndpoint>, inquirer: any) => {
    const nullCertChoice = {
      name: 'No SNI Endpoint',
      value: null,
    }

    const certChoices = certs.map((cert: SniEndpoint) => {
      const certName = cert.display_name || cert.name
      const domainsLength = cert.ssl_cert.cert_domains?.length

      if (domainsLength) {
        let domainsList = cert.ssl_cert.cert_domains?.slice(0, 4).join(', ')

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

  async run(): Promise<Domain> {
    const {args, flags} = await this.parse(DomainsAdd)
    const {hostname} = args

    const {platform} = createSDK(this.heroku, {extensions: [appExtensions, domainExtensions]})

    ux.action.start(`Adding ${color.name(hostname)} to ${color.app(flags.app)}`)

    const domain = await platform.domain.add(flags.app, hostname, {
      poller: {
        onStart(domain) {
          // Stop the current spinner
          ux.action.stop()
          // Start a new spinner
          ux.action.start(`Waiting for ${color.name(domain.hostname)}`)
        },
        onStop: () => ux.action.stop(),
      },
      resolveSniEndpoint: async (certs: SniEndpoint[]) => {
        // Only reached with more than one SNI endpoint; with --no-cert, choose none without asking.
        if (flags['no-cert']) return null

        // When ACM is enabled a custom SNI endpoint can't be attached, so skip
        // the (useless) chooser and leave the SNI endpoint unset (W-17760520).
        const {acm} = await platform.app.info(flags.app) as App
        if (acm) {
          return
        }

        // Runs before the domain is created, so failing here under --json changes nothing.
        if (this.jsonEnabled()) {
          const names = certs.map(cert => cert.name).join(', ')
          throw new Error(`${flags.app} has more than one SNI endpoint. Pass --cert with the one to use for ${hostname} (${names}), or --no-cert for none; commands don't prompt with --json.`)
        }

        ux.action.stop('resolving SNI endpoint')
        const inquirer = await lazyModuleLoader.loadInquirer()
        const certSelection = await this.certSelect(certs, inquirer)
        ux.action.start(`Adding ${color.name(hostname)} to ${color.app(flags.app)}`)

        return certSelection
      },
      sniEndpoint: flags.cert,
      wait: flags.wait,
    })
    ux.action.stop()

    this.log(`Configure your app's DNS provider to point to the DNS Target ${color.name(domain.cname || '')}.
    For help, see ${color.info('https://devcenter.heroku.com/articles/custom-domains')}`)

    if (!flags.wait && domain.status !== 'succeeded' && domain.status !== 'none') {
      this.log('')
      this.log(`The domain ${color.name(hostname)} has been enqueued for addition`)
      const command = `heroku domains:wait ${quote(hostname)}`
      this.log(`Run ${color.code(command)} to wait for completion`)
    }

    return domain
  }
}
