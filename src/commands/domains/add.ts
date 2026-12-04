import type {SniEndpoint} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color} from '@heroku/heroku-cli-util'
import {domainExtensions, type DomainWithDnsRecordType, SniEndpointAmbiguousError} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import {quote} from '../../lib/config/quote.js'
import {lazyModuleLoader} from '../../lib/lazy-module-loader.js'
import {createSDK} from '../../lib/sdk.js'

type CertChoice = {
  name: string;
  value: null | string | undefined;
}

/**
 * SniEndpointAmbiguousError, reworded for the CLI's flags. Keeps its `id` and `statusCode`,
 * so the --json error document still identifies it, and the SDK error as `cause`.
 */
function withCertFlagHint(error: SniEndpointAmbiguousError, hostname: string): Error {
  const names = error.matches.map(endpoint => endpoint.name).join(', ')
  const message = `${error.appIdentity} has more than one SNI endpoint. Pass --cert with the one to use for ${hostname} (${names}), or --no-cert for none; commands don't prompt with --json.`
  return Object.assign(new Error(message, {cause: error}), {id: error.id, statusCode: error.statusCode})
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

  async run(): Promise<DomainWithDnsRecordType> {
    const {args, flags} = await this.parse(DomainsAdd)
    const {hostname} = args

    const {platform} = createSDK(this.heroku, {extensions: [domainExtensions]})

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
      // The SDK calls this only with more than one SNI endpoint and ACM off. Commands don't
      // prompt with --json, so there the SDK throws SniEndpointAmbiguousError instead.
      resolveSniEndpoint: this.jsonEnabled()
        ? undefined
        : async (certs: SniEndpoint[]) => {
          ux.action.stop('resolving SNI endpoint')
          const inquirer = await lazyModuleLoader.loadInquirer()
          const certSelection = await this.certSelect(certs, inquirer)
          ux.action.start(`Adding ${color.name(hostname)} to ${color.app(flags.app)}`)

          return certSelection
        },
      sniEndpoint: flags['no-cert'] ? null : flags.cert,
      wait: flags.wait,
    }).catch((error: unknown) => {
      throw error instanceof SniEndpointAmbiguousError ? withCertFlagHint(error, hostname) : error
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
