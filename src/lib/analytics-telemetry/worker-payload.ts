import type {
  CLIError, HerokulyticsData, Telemetry, WorkerData,
} from './telemetry-config.js'

import {scrubErrorText, scrubStack} from './telemetry-scrubbing.js'

// Errors are serialized to plain objects with an `_type: 'error'` tag so
// the worker can reconstruct an Error instance. Other payloads pass
// through unchanged.
export interface SerializedError {
  [key: string]: unknown
  _type: 'error'
  message: string
  name: string
  stack?: string
}
export type SerializedWorkerData = HerokulyticsData | SerializedError | Telemetry

/**
 * The Heroku API's error code (`not_found`, `forbidden`, `two_factor`), from
 * a HerokuAPIError's response body. A raw HTTPError's body is the whole
 * response and could hold anything, so only a short snake_case string is
 * accepted.
 */
export function apiErrorId(error: CLIError): string | undefined {
  const id = error.body?.id
  return typeof id === 'string' && /^[a-z][a-z\d_]{0,63}$/.test(id) ? id : undefined
}

/**
 * The HTTP status of a failed request, from whichever field carries it.
 */
export function errorStatusCode(error: CLIError): number | undefined {
  const statusCode = error.http?.statusCode ?? error.statusCode
  return typeof statusCode === 'number' ? statusCode : undefined
}

/**
 * Convert data for the telemetry worker into a payload that is safe to
 * serialize and send. Errors are copied field by field and scrubbed; other
 * payloads pass through.
 */
export function toSerializedPayload(data: WorkerData): SerializedWorkerData {
  if (data instanceof Error) {
    // Allowlist, never spread the error. Errors carry live objects that are
    // not safe to ship: a HerokuAPIError's `http` is an HTTPError whose own
    // `.http` is the request/response pair, including the Authorization
    // header. Those objects are circular, so JSON.stringify threw and the
    // error was silently dropped. Only the fields the worker and the clients
    // read are copied; free text is scrubbed of credentials.
    const errorData = data as CLIError
    const message = scrubErrorText(errorData.message)
    const payload: SerializedError = {
      _type: 'error',
      cliRunDuration: errorData.cliRunDuration,
      code: errorData.code,
      message,
      name: errorData.name,
      stack: scrubStack(errorData, message),
      statusCode: errorData.statusCode,
    }

    const id = apiErrorId(errorData)
    if (id !== undefined) {
      payload.body = {id}
    }

    // isExpectedError reads http.statusCode and oclif.exit; nothing else
    // from either object is needed.
    if (errorData.http?.statusCode !== undefined) {
      payload.http = {statusCode: errorData.http.statusCode}
    }

    // The SIGINT handler snapshots whether stdin was a TTY at signal time.
    if (typeof errorData.context?.isTTY === 'boolean') {
      payload.context = {isTTY: errorData.context.isTTY}
    }

    if (errorData.oclif?.exit !== undefined) {
      payload.oclif = {exit: errorData.oclif.exit}
    }

    return payload
  }

  // Discriminate the remaining, non-Error variants of WorkerData by _type
  // so a new variant becomes a compile error here rather than silently
  // falling through.
  switch (data._type) {
    case 'herokulytics':
    case 'otel': {
      return data
    }

    default: {
      const _exhaustive: never = data
      return _exhaustive
    }
  }
}
