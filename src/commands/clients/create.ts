import type {OauthClient} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args, ux} from '@oclif/core'

import {validateURL} from '../../lib/clients/clients.js'
import {createSDK} from '../../lib/sdk.js'

export default class ClientsCreate extends Command {
  static args = {
    name: Args.string({description: 'name of the OAuth client', required: true}),
    redirect_uri: Args.string({description: 'redirect URL of the OAuth client', required: true}),
  }
  static description = 'create a new OAuth client'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku clients:create "Amazing" https://amazing-client.herokuapp.com/auth/heroku/callback'),
    color.command('heroku clients:create "Amazing" https://amazing-client.herokuapp.com/auth/heroku/callback --json | jq -r .secret'),
  ]
  static flags = {
    shell: flags.boolean({char: 's', description: 'output in shell format, the default (use to override HEROKU_CONTENT_TYPE=json)', exclusive: ['json']}),
  }
  // --shell wins over HEROKU_CONTENT_TYPE=json; `exclusive` rejects --shell with --json.
  static jsonSuppressedBy: Array<keyof typeof ClientsCreate.flags> = ['shell']

  async run(): Promise<OauthClient> {
    const {platform} = createSDK(this.heroku)
    const {args} = await this.parse(ClientsCreate)

    const {name, redirect_uri} = args
    validateURL(redirect_uri)

    ux.action.start(`Creating ${name}`)

    const client = await platform.oauthClient.create({name, redirect_uri})

    ux.action.stop()

    // Plain KEY=value lines (no color), so the output is safe to eval.
    this.log(`HEROKU_OAUTH_ID=${client.id}`)
    this.log(`HEROKU_OAUTH_SECRET=${client.secret}`)

    return client
  }
}
