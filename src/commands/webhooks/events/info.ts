import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../../lib/sdk.js'
import {getWebhookType} from '../../../lib/webhooks/util.js'

export default class Info extends Command {
  static args = {
    id: Args.string({description: 'ID of the webhook event', required: true}),
  }
  static description = 'info for a webhook event on an app'
  static examples = [
    `${color.command('heroku webhooks:events:info')} 99999999-9999-9999-9999-999999999999`,
  ]
  static flags = {
    app: flags.app(),
    pipeline: flags.pipeline({char: 'p', description: 'pipeline on which to list', hidden: true}),
    remote: flags.remote(),
  }

  async run() {
    const {args, flags} = await this.parse(Info)
    const {identity, type} = getWebhookType(flags)
    const {platform} = createSDK(this.heroku)

    ux.warn('heroku webhooks:event:info is deprecated, please use heroku webhooks:deliveries:info')

    const webhookEvent = type === 'pipeline'
      ? await platform.pipelineWebhookEvent.info(identity, args.id)
      : await platform.appWebhookEvent.info(identity, args.id)

    const obj = {
      payload: JSON.stringify(webhookEvent.payload, null, 2),
    }

    this.log(hux.styledHeader(webhookEvent.id))
    this.log(hux.styledObject(obj))

    return webhookEvent
  }
}
