import type {DomainWithDnsRecordType} from '@heroku/sdk/extensions/platform'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {withDnsRecordType} from '@heroku/sdk/resources/platform/domain'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class DomainsUpdate extends Command {
  static args = {
    hostname: Args.string({description: 'unique identifier of the domain or full hostname', required: true}),
  }
  static description = 'update a domain to use a different SSL certificate on an app'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku domains:update www.example.com --cert mycert'),
    color.command("heroku domains:update www.example.com --cert mycert --json | jq -r '.sni_endpoint.name'"),
  ]
  static flags = {
    app: flags.app({required: true}),
    cert: flags.string({
      description: 'the name or id of the certificate you want to use for this domain',
      required: true,
    }),
    remote: flags.remote(),
  }

  async run(): Promise<DomainWithDnsRecordType> {
    const {args, flags} = await this.parse(DomainsUpdate)
    const {hostname} = args

    ux.action.start(`Updating ${color.name(hostname)} to use ${color.name(flags.cert)} certificate`)
    const {platform} = createSDK(this.heroku)
    const domain = await platform.domain.update(flags.app, hostname, {sni_endpoint: flags.cert})
    ux.action.stop()
    return withDnsRecordType(domain)
  }
}
