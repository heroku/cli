import type {OauthClient} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class ClientsRotate extends Command {
  static args = {
    id: Args.string({description: 'ID of the OAuth client', required: true}),
  }
  static description = 'rotate OAuth client secret'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku clients:rotate 36120128-fee7-455e-8b7f-807aee130946'),
    color.command('heroku clients:rotate 36120128-fee7-455e-8b7f-807aee130946 --shell'),
  ]
  static flags = {
    shell: flags.boolean({char: 's', description: 'output in shell format (overrides HEROKU_CONTENT_TYPE=json)', exclusive: ['json']}),
  }
  // --shell wins over HEROKU_CONTENT_TYPE=json; `exclusive` rejects --shell with --json.
  static jsonSuppressedBy: Array<keyof typeof ClientsRotate.flags> = ['shell']

  async run(): Promise<OauthClient> {
    const {platform} = createSDK(this.heroku)
    const {args, flags} = await this.parse(ClientsRotate)

    ux.action.start(`Rotating secret for ${color.name(args.id)}`)

    const client = await platform.oauthClient.rotateCredentials(args.id)

    ux.action.stop()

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
