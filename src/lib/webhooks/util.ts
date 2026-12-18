import * as color from '@heroku/heroku-cli-util/color'
import {ux} from '@oclif/core/ux'

export type WebhookType
  = | {basePath: string; display: string; identity: string; type: 'app'}
  | {basePath: string; display: string; identity: string; type: 'pipeline'}

export function getWebhookType(flags: {app?: string; pipeline?: string}): WebhookType {
  if (flags.pipeline) {
    return {
      basePath: `/pipelines/${flags.pipeline}`,
      display: color.pipeline(flags.pipeline),
      identity: flags.pipeline,
      type: 'pipeline',
    }
  }

  if (flags.app) {
    return {
      basePath: `/apps/${flags.app}`,
      display: color.app(flags.app),
      identity: flags.app,
      type: 'app',
    }
  }

  return ux.error('No app specified')
}
