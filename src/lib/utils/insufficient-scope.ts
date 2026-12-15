/**
 * True when an API call failed with 403 `insufficient_scope`: a granular token that doesn't
 * allow this request. Any other error (including 401) is false, so callers rethrow those.
 */
export function isInsufficientScope(error: unknown): boolean {
  const e = error as undefined | {body?: {id?: string}; http?: {body?: {id?: string}; statusCode?: number}; statusCode?: number}
  const statusCode = e?.http?.statusCode ?? e?.statusCode
  const id = e?.body?.id ?? e?.http?.body?.id
  return statusCode === 403 && id === 'insufficient_scope'
}
