import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../../lib/sdk.js'
import {getWebhookType} from '../../../lib/webhooks/util.js'

export default class DeliveriesInfo extends Command {
  static args = {
    id: Args.string({description: 'ID of the webhook event', required: true}),
  }
  static description = 'info for a webhook event on an app'
  static examples = [
    `${color.command('heroku webhooks:deliveries:info')} 99999999-9999-9999-9999-999999999999`,
  ]
  static flags = {
    app: flags.app(),
    pipeline: flags.pipeline({char: 'p', description: 'pipeline on which to list', hidden: true}),
    remote: flags.remote(),
  }

  async run() {
    const {args, flags} = await this.parse(DeliveriesInfo)
    const {identity, type} = getWebhookType(flags)
    const {platform} = createSDK(this.heroku)

    const delivery = type === 'pipeline'
      ? await platform.pipelineWebhookDelivery.info(identity, args.id)
      : await platform.appWebhookDelivery.info(identity, args.id)

    const event = type === 'pipeline'
      ? await platform.pipelineWebhookEvent.info(identity, delivery.event.id)
      : await platform.appWebhookEvent.info(identity, delivery.event.id)

    /* eslint-disable perfectionist/sort-objects */
    const obj = {
      Created: delivery.created_at,
      Event: delivery.event.id,
      Webhook: delivery.webhook.id,
      Status: delivery.status,
      Include: delivery.event.include,
      Level: delivery.webhook.level,
      Attempts: delivery.num_attempts,
      Code: delivery.last_attempt && delivery.last_attempt.code,
      Error: delivery.last_attempt && delivery.last_attempt.error_class,
      'Next Attempt': delivery.next_attempt_at,
    }
    /* eslint-enable perfectionist/sort-objects */

    this.log(hux.styledHeader(delivery.id))
    this.log(hux.styledObject(obj))

    this.log(hux.styledHeader('Event Payload'))
    this.log(ux.colorizeJson(event.payload))

    return {delivery, event}
  }
}
