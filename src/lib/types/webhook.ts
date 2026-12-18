import type {AppWebhookEvent} from '@heroku/types/3.sdk'

// `published_at` is present on every event payload but missing from the
// @heroku/types schema.
export type ExtendedAppWebhookEvent = AppWebhookEvent & {
  payload: AppWebhookEvent['payload'] & {published_at?: string}
}
