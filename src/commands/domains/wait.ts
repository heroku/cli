import type {Domain} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {domainExtensions} from '@heroku/sdk/extensions/platform'
import {Args} from '@oclif/core'
import {ux} from '@oclif/core/ux'

import {createSDK} from '../../lib/sdk.js'

export default class DomainsWait extends Command {
  static args = {
    hostname: Args.string({description: 'unique identifier of the domain or full hostname'}),
  }
  static description = 'wait for domain to be active for an app'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku domains:wait www.example.com'),
    color.command("heroku domains:wait --json | jq -r '.[] | [.hostname, .status] | @tsv'"),
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }

  async run(): Promise<Domain[]> {
    const {args, flags} = await this.parse(DomainsWait)
    const {platform} = createSDK(this.heroku, {extensions: [domainExtensions]})

    return platform.domain.wait(flags.app, {
      hostname: args.hostname,
      poller: {
        onStart: domain => ux.action.start(`Waiting for ${color.name(domain.hostname)}`),
        onStop: () => ux.action.stop(),
      },
    })
  }
}
