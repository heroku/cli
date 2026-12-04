import type {Domain} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class DomainsRemove extends Command {
  static args = {
    hostname: Args.string({description: 'unique identifier of the domain or full hostname', required: true}),
  }
  static description = 'remove a domain from an app'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku domains:remove www.example.com'),
    color.command("heroku domains:remove www.example.com --json | jq -r '.hostname'"),
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }

  async run(): Promise<Domain> {
    const {args, flags} = await this.parse(DomainsRemove)

    ux.action.start(`Removing ${color.green(args.hostname)} from ${color.app(flags.app)}`)
    const {platform} = createSDK(this.heroku)
    const domain = await platform.domain.delete(flags.app, args.hostname)
    ux.action.stop()
    return domain
  }
}
