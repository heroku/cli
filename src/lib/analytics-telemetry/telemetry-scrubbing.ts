import {CREDENTIAL_PATTERNS, Scrubber} from '@heroku/js-blanket'
import os from 'node:os'

let credentialScrubber: Scrubber | undefined

// The user's home directory as it appears in paths: macOS and Linux homes,
// Windows profiles with either slash (stack traces use file:///C:/Users/...),
// and the legacy Windows location. The name is any run of characters up to
// the next separator, whitespace, quote or bracket.
const HOME_DIR_PATTERNS: readonly RegExp[] = [
  // Windows first, so `C:/Users/jane` is not matched as a POSIX `/Users/jane`.
  /\b[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/][^\\/\s"'`()<>[\]{}:]{1,255}/gi,
  /(?<![\w.-])\/(?:Users|home)\/[^/\s"'`()<>[\]{}:]{1,255}/g,
]

// Error text is scrubbed in the command's process before the worker is
// spawned, and scrubbing time grows with length (about 130 ms per MB), so
// longer text is cut. A credential that crosses the cut no longer matches its
// pattern and would be sent partly in the clear, so the scrubbed window is
// longer than what is kept by more than the longest credential the patterns
// match (16 KB).
const MAX_ERROR_TEXT_LENGTH = 64 * 1024
const SCRUB_MARGIN = 16 * 1024

/**
 * Replace credentials (tokens, Authorization headers, URL passwords, secret
 * query parameters, JWTs and similar) in free text or in a structure. Uses
 * only CREDENTIAL_PATTERNS: field-name matching is not applied, so ordinary
 * values such as `code` or `name` pass through untouched. Non-string
 * primitives are returned as they are.
 */
export function scrubCredentials<T>(value: T): T {
  credentialScrubber ??= new Scrubber({patterns: [...CREDENTIAL_PATTERNS]})
  return credentialScrubber.scrub(value).data
}

/**
 * Replace the user's home directory in free text with `~`. Stack frames and
 * file errors (ENOENT, EACCES) carry absolute paths, and the home directory
 * usually contains the user's name. Replaces the actual home directory first,
 * so homes outside the usual locations are covered too, then any path under
 * a standard home location, which also covers other users' homes.
 */
export function redactHomeDir(text: string): string {
  const home = os.homedir()
  let result = home.length > 1 ? text.split(home).join('~') : text
  for (const pattern of HOME_DIR_PATTERNS) {
    result = result.replace(pattern, '~')
  }

  return result
}

/**
 * Scrub free text from an error before it leaves the process: credentials
 * first, then the home directory. Text longer than 64 KB is cut to its first
 * 64 KB.
 */
export function scrubErrorText<T extends string | undefined>(text: T): T {
  if (typeof text !== 'string') return text
  if (text.length <= MAX_ERROR_TEXT_LENGTH) return redactHomeDir(scrubCredentials(text)) as T

  const window = text.slice(0, MAX_ERROR_TEXT_LENGTH + SCRUB_MARGIN)
  const scrubbed = redactHomeDir(scrubCredentials(window))
  // Only a credential cut at the window's end can escape scrubbing. It starts
  // at most SCRUB_MARGIN before that end, so at or after the 64 KB mark.
  // Replacements earlier in the window can shorten the text and move it
  // before the mark, so keep that much less.
  const keep = Math.min(MAX_ERROR_TEXT_LENGTH, MAX_ERROR_TEXT_LENGTH + scrubbed.length - window.length)
  return `${scrubbed.slice(0, keep)} [truncated]` as T
}

/**
 * Scrub an error's stack. A V8 stack starts with `name: message`, so a long
 * message would push the frames past the cut; the message is replaced with
 * its already-scrubbed form and the frames are scrubbed on their own.
 */
export function scrubStack(error: Error, scrubbedMessage: string): string | undefined {
  const {stack} = error
  if (typeof stack !== 'string') return stack

  const header = `${error.name}: ${error.message}`
  return stack.startsWith(header) && error.message
    ? `${error.name}: ${scrubbedMessage}${scrubErrorText(stack.slice(header.length))}`
    : scrubErrorText(stack)
}

/**
 * Describe a caught error for debug output: its stack (which starts with the
 * name and message), scrubbed of credentials and the home directory. Only the text is used, never the
 * error's other properties, because an HTTP error carries its request headers.
 * Scrubbing the Error object itself would print nothing useful: the scrubber
 * copies only enumerable properties, and `message` and `stack` are not.
 */
export function describeError(error: unknown): string {
  const text = error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error)
  return scrubErrorText(text)
}
