import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core/ux'

import {createSDK} from '../../lib/sdk.js'
import {getWebhookType} from '../../lib/webhooks/util.js'

export default class Webhooks extends Command {
  static description = 'list webhooks on an app'
  static examples = [`${color.command('heroku webhooks')}`]
  static flags = {
    app: flags.app(),
    pipeline: flags.pipeline({
      char: 'p',
      description:
      'pipeline on which to list',
      hidden: true,
    }),
    remote: flags.remote(),
  }

  async run() {
    const {flags} = await this.parse(Webhooks)
    const {display, identity, type} = getWebhookType(flags)
    const {platform} = createSDK(this.heroku)

    const webhooks = type === 'pipeline'
      ? await platform.pipelineWebhook.list(identity)
      : await platform.appWebhook.list(identity)

    if (webhooks.length === 0) {
      ux.stdout(`${display} has no webhooks\nUse ${color.command('heroku webhooks:add')} to add one.`)
      return webhooks
    }

    webhooks.sort((a, b) => Date.parse(a.created_at!) - Date.parse(b.created_at!))
    /* eslint-disable perfectionist/sort-objects */
    this.log(hux.table(webhooks, {
      id: {
        header: 'Webhook ID',
      },
      url: {
        header: 'URL',
      },
      include: {
        header: 'Include',
        get: row => (row.include!).join(','),
      },
      level: {
        header: 'Level',
      },
    }))
    /* eslint-enable perfectionist/sort-objects */

    return webhooks
  }
}
