import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core/ux'

import {createSDK} from '../../../lib/sdk.js'
import {ExtendedAppWebhookEvent} from '../../../lib/types/webhook.js'
import {TableRow} from '../../../lib/utils/table-utils.js'
import {getWebhookType} from '../../../lib/webhooks/util.js'

type Event = TableRow<ExtendedAppWebhookEvent>

export default class EventsIndex extends Command {
  static description = 'list webhook events on an app'
  static examples = [
    `${color.command('heroku webhooks:events')}`,
  ]
  static flags = {
    app: flags.app(),
    pipeline: flags.pipeline({char: 'p', description: 'pipeline on which to list', hidden: true}),
    remote: flags.remote(),
  }

  async run() {
    const {flags} = await this.parse(EventsIndex)
    const {display, identity, type} = getWebhookType(flags)
    const {platform} = createSDK(this.heroku)

    ux.warn('heroku webhooks:event is deprecated, please use heroku webhooks:deliveries')

    const events: Event[] = type === 'pipeline'
      ? await platform.pipelineWebhookEvent.list(identity)
      : await platform.appWebhookEvent.list(identity)

    if (events.length === 0) {
      this.log(`${display} has no events`)
    } else {
      events.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))

      /* eslint-disable perfectionist/sort-objects */
      this.log(hux.table(events, {
        id: {
          header: 'Event ID',
        },
        resource: {
          header: 'Resource',
          get: (w: Event) => w.payload.resource,
        },
        action: {
          header: 'Action',
          get: (w: Event) => w.payload.action,
        },
        published_at: {
          header: 'Published At',
          get: (w: Event) => w.payload.published_at,
        },
      }))
      /* eslint-enable perfectionist/sort-objects */
    }

    return events
  }
}
