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
  ]
  static flags = {
    shell: flags.boolean({char: 's', description: 'output in shell format (overrides HEROKU_CONTENT_TYPE=json)', exclusive: ['json']}),
  }
  // oclif decides JSON mode by calling jsonEnabled() with no arguments, including after
  // run() returns (to print the result) and in catch(). Parsed flags aren't visible there,
  // so run() records --shell here. --shell with --json is rejected by `exclusive`; this
  // only makes --shell win over HEROKU_CONTENT_TYPE=json.
  private shell = false

  public jsonEnabled(): boolean {
    return !this.shell && super.jsonEnabled()
  }

  async run(): Promise<OauthClient> {
    const {platform} = createSDK(this.heroku)
    const {args, flags} = await this.parse(ClientsCreate)
    this.shell = flags.shell

    const {name, redirect_uri} = args
    validateURL(redirect_uri)

    ux.action.start(`Creating ${name}`)

    const client = await platform.oauthClient.create({name, redirect_uri})

    ux.action.stop()

    // Shell format is the default human output, so --shell only matters for HEROKU_CONTENT_TYPE=json.
    this.log(`${color.label('HEROKU_OAUTH_ID')}=${color.name(client.id)}`)
    this.log(`${color.label('HEROKU_OAUTH_SECRET')}=${color.info(client.secret)}`)

    return client
  }
}
