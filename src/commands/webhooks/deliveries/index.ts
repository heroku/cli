import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {AppWebhookDelivery} from '@heroku/types/3.sdk'

import {createApiClient, createSDK} from '../../../lib/sdk.js'
import {getWebhookType} from '../../../lib/webhooks/util.js'

// `hux.table`'s generic constraint requires an index signature, which a
// declared `interface` doesn't structurally provide — the mapped type
// produces a fresh object type that does.
type Delivery = {[K in keyof AppWebhookDelivery]: AppWebhookDelivery[K]}

export default class Deliveries extends Command {
  static description = 'list webhook deliveries on an app'
  static examples = [
    `${color.command('heroku webhooks:deliveries')}`,
  ]
  static flags = {
    app: flags.app(),
    pipeline: flags.pipeline({char: 'p', description: 'pipeline on which to list', hidden: true}),
    remote: flags.remote(),
    status: flags.string({char: 's', description: 'filter deliveries by status'}),
  }

  async run() {
    const {flags} = await this.parse(Deliveries)
    const {display, identity, type} = getWebhookType(flags)
    const max = 1000
    const range = `seq ..; order=desc,max=${max}`

    let deliveries: Delivery[]
    if (flags.status) {
      // No route metadata exposes the `eq[status]` filter, so this call goes
      // through the raw client rather than the typed resource method.
      const basePath = type === 'pipeline'
        ? `/pipelines/${identity}/webhook-deliveries`
        : `/apps/${identity}/webhook-deliveries`
      const client = createApiClient(this.heroku)
      const response = await client.get(`${basePath}?eq[status]=${encodeURIComponent(flags.status)}`, {
        headers: {
          Accept: 'application/vnd.heroku+json; version=3.sdk',
          Range: range,
        },
      })
      deliveries = await response.json() as Delivery[]
    } else {
      const {platform} = createSDK(this.heroku)
      deliveries = type === 'pipeline'
        ? await platform.withHeaders({Range: range}).pipelineWebhookDelivery.list(identity)
        : await platform.withHeaders({Range: range}).appWebhookDelivery.list(identity)
    }

    if (deliveries.length === 0) {
      this.log(`${display} has no deliveries`)
    } else {
      const code = (w: Delivery) => (w.last_attempt && w.last_attempt.code && String(w.last_attempt.code)) || ''

      deliveries.reverse()

      if (deliveries.length === max) {
        this.warn(`Only showing the ${max} most recent deliveries`)
        this.warn('It is possible to filter deliveries by using the --status flag')
      }

      /* eslint-disable perfectionist/sort-objects */
      this.log(hux.table(deliveries, {
        id: {
          header: 'Delivery ID',
        },
        created_at: {
          header: 'Created', get: (w: Delivery) => w.created_at,
        },
        status: {
          header: 'Status', get: (w: Delivery) => w.status,
        },
        include: {
          header: 'Include', get: (w: Delivery) => w.event.include,
        },
        level: {
          header: 'Level', get: (w: Delivery) => w.webhook.level,
        },
        num_attempts: {
          header: 'Attempts', get: (w: Delivery) => String(w.num_attempts),
        },
        last_code: {
          header: 'Code', get: code,
        },
        last_error: {
          header: 'Error', get: (w: Delivery) => (w.last_attempt && w.last_attempt.error_class) || '',
        },
        next_attempt_at: {
          header: 'Next Attempt', get: (w: Delivery) => w.next_attempt_at || '',
        },
      }))
      /* eslint-enable perfectionist/sort-objects */
    }

    return deliveries
  }
}
