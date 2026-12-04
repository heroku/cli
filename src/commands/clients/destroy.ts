import type {OauthClient} from '@heroku/types/3.sdk'

import {Command} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class ClientsDestroy extends Command {
  static args = {
    id: Args.string({description: 'ID of the OAuth client', required: true}),
  }
  static description = 'destroy an OAuth client'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku clients:destroy 36120128-fee7-455e-8b7f-807aee130946'),
  ]

  async run(): Promise<OauthClient> {
    const {platform} = createSDK(this.heroku)
    const {args} = await this.parse(ClientsDestroy)

    ux.action.start(`Destroying ${color.name(args.id)}`)

    const client = await platform.oauthClient.delete(args.id)

    ux.action.stop()

    return client
  }
}
