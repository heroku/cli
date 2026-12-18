import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core/ux'

import {createApiClient} from '../../lib/sdk.js'
import {getWebhookType} from '../../lib/webhooks/util.js'

export default class WebhooksAdd extends Command {
  static description = 'add a webhook to an app'
  static examples = [
    `${color.command('heroku webhooks:add')} -i api:dyno -l notify -u https://example.com/hooks`,
  ]
  static flags = {
    app: flags.app(),
    authorization: flags.string({char: 't', description: 'authorization header to send with webhooks'}),
    include: flags.string({char: 'i', description: 'comma delimited event types your server will receive ', required: true}),
    level: flags.string({char: 'l', description: 'notify does not retry, sync will retry until successful or timeout', required: true}),
    pipeline: flags.pipeline({char: 'p', description: 'pipeline on which to list', hidden: true}),
    remote: flags.remote(),
    secret: flags.string({char: 's', description: 'value to sign delivery with in Heroku-Webhook-Hmac-SHA256 header'}),
    url: flags.string({char: 'u', description: 'URL for receiver', required: true}),
  }

  async run() {
    const {flags} = await this.parse(WebhooksAdd)
    const {display, identity, type} = getWebhookType(flags)
    // The signing secret is only ever returned via the `Heroku-Webhook-Secret`
    // response header, never in the body — route dispatch discards headers, so
    // this call goes through the raw client to read it.
    const client = createApiClient(this.heroku)

    ux.action.start(`Adding webhook to ${display}`)

    const path = type === 'pipeline'
      ? `/pipelines/${identity}/webhooks`
      : `/apps/${identity}/webhooks`

    const response = await client.post(path, {
      authorization: flags.authorization,
      include: flags.include.split(',').map((s: string) => s.trim()),
      level: flags.level,
      secret: flags.secret,
      url: flags.url,
    }, {
      headers: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
    })

    const webhook = await response.json()

    ux.action.stop()

    const secret = response.headers.get('heroku-webhook-secret')
    if (secret) {
      this.log(hux.styledHeader('Webhooks Signing Secret'))
      ux.stdout(secret)
    } else {
      ux.warn('no secret found')
    }

    return webhook
  }
}
