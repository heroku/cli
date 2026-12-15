import {HerokuAPIError} from '@heroku-cli/command'
import {type HTTPError} from '@heroku/http-call'
import {ExperimentalFeatureNotFoundError} from '@heroku/sdk/extensions/platform'

type ErrorBody = {app?: {name?: string}; id?: string; message?: string; url?: string}

/**
 * Rebuild the legacy HerokuAPIError from a Platform error so labs commands render the same
 * message, `Error ID` / `See <url>` trailers, and oclif exit code as before the SDK migration.
 *
 * - ExperimentalFeatureNotFoundError: the SDK keeps the underlying 404 as `cause`, which still carries the
 *   server id and url, so rebuild from that body.
 * - Any other error with an HTTP status and a body message (heroku-fetch HTTP errors): rebuild
 *   from its own body.
 * - Anything else (for example an AbortError from cancellation): pass through unchanged.
 */
export function toLegacyApiError(error: unknown): unknown {
  if (error instanceof ExperimentalFeatureNotFoundError) {
    const cause = error.cause as undefined | {body?: ErrorBody}
    return cause?.body?.message ? legacyError(cause.body, 404) : error
  }

  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return error
  const {body, statusCode} = error as {body?: ErrorBody; statusCode: unknown}
  if (typeof statusCode !== 'number' || !body?.message) return error
  return legacyError(body, statusCode)
}

function legacyError(body: ErrorBody, statusCode: number): HerokuAPIError {
  // HerokuAPIError only reads `body` from the HTTPError it is given, so the minimal shape suffices.
  return new HerokuAPIError({body, statusCode} as unknown as HTTPError)
}
