import * as color from '@heroku/heroku-cli-util/color'
import {ux} from '@oclif/core/ux'

export type WebhookType
  = | {display: string; identity: string; type: 'app'}
  | {display: string; identity: string; type: 'pipeline'}

export function getWebhookType(flags: {app?: string; pipeline?: string}): WebhookType {
  if (flags.pipeline) {
    return {
      display: color.pipeline(flags.pipeline),
      identity: flags.pipeline,
      type: 'pipeline',
    }
  }

  if (flags.app) {
    return {
      display: color.app(flags.app),
      identity: flags.app,
      type: 'app',
    }
  }

  return ux.error('No app specified')
}
