import type {DomainWithDnsRecordType} from '@heroku/sdk/extensions/platform'

import {Command, flags} from '@heroku-cli/command'
import {hux} from '@heroku/heroku-cli-util'
import * as color from '@heroku/heroku-cli-util/color'
import {withDnsRecordType} from '@heroku/sdk/resources/platform/domain'
import {Args} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class DomainsInfo extends Command {
  static args = {
    hostname: Args.string({description: 'unique identifier of the domain or full hostname', required: true}),
  }
  static description = 'show detailed information for a domain on an app'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku domains:info www.example.com'),
    color.command('heroku domains:info www.example.com --json'),
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }

  async run(): Promise<DomainWithDnsRecordType> {
    const {args, flags} = await this.parse(DomainsInfo)
    const {platform} = createSDK(this.heroku)
    const res = await platform.domain.info(flags.app, args.hostname)
    const domain = {
      ...res,
      app: res.app && res.app.name,
    }
    this.log(hux.styledObject(domain))
    return withDnsRecordType(res)
  }
}
