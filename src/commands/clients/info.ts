import type {OauthClient} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {Args} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class ClientsInfo extends Command {
  static args = {
    id: Args.string({description: 'ID of the OAuth client', required: true}),
  }
  static description = 'show details of an oauth client'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku clients:info 36120128-fee7-455e-8b7f-807aee130946'),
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
    const {args, flags} = await this.parse(ClientsInfo)
    this.shell = flags.shell

    const client = await platform.oauthClient.info(args.id)

    if (flags.shell) {
      this.log(`HEROKU_OAUTH_ID=${client.id}`)
      this.log(`HEROKU_OAUTH_SECRET=${client.secret}`)
    } else {
      this.log(hux.styledHeader(`${client.name}`))
      this.log(hux.styledObject(client))
    }

    return client
  }
}
