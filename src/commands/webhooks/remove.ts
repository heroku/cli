import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'
import {getWebhookType} from '../../lib/webhooks/util.js'

export default class WebhooksRemove extends Command {
  static args = {
    id: Args.string({description: 'id of webhook to remove', required: true}),
  }
  static description = 'removes a webhook from an app'
  static examples = [
    `${color.command('heroku webhooks:remove')} 99999999-9999-9999-9999-999999999999`,
  ]
  static flags = {
    app: flags.app(),
    pipeline: flags.pipeline({char: 'p', description: 'pipeline on which to list', hidden: true}),
    remote: flags.remote(),
  }

  async run() {
    const {args, flags} = await this.parse(WebhooksRemove)
    const {display, identity, type} = getWebhookType(flags)
    const {platform} = createSDK(this.heroku)

    ux.action.start(`Removing webhook ${args.id} from ${display}`)

    const webhook = type === 'pipeline'
      ? await platform.pipelineWebhook.delete(identity, args.id)
      : await platform.appWebhook.delete(identity, args.id)

    ux.action.stop()

    return webhook
  }
}
