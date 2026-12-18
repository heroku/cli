import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {Args} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'
import {getWebhookType} from '../../lib/webhooks/util.js'

export default class WebhooksInfo extends Command {
  static args = {
    id: Args.string({description: 'ID of the webhook', required: true}),
  }
  static description = 'info for a webhook on an app'
  static examples = [`${color.command('heroku webhooks:info')} 99999999-9999-9999-9999-999999999999`]
  static flags = {
    app: flags.app(),
    pipeline: flags.pipeline({char: 'p', description: 'pipeline on which to list', hidden: true}),
    remote: flags.remote(),
  }

  async run() {
    const {args, flags} = await this.parse(WebhooksInfo)
    const {identity, type} = getWebhookType(flags)
    const {platform} = createSDK(this.heroku)

    const webhook = type === 'pipeline'
      ? await platform.pipelineWebhook.info(identity, args.id)
      : await platform.appWebhook.info(identity, args.id)

    const obj = {
      Include: (webhook.include!).join(','),
      Level: webhook.level,
      URL: webhook.url,
      'Webhook ID': webhook.id,
    }

    this.log(hux.styledHeader(webhook.id!))
    this.log(hux.styledObject(obj))

    return webhook
  }
}
