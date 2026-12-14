import {CREDENTIAL_PATTERNS, Scrubber} from '@heroku/js-blanket'
import os from 'node:os'

let credentialScrubber: Scrubber | undefined

// A character of a name in a path: anything but a separator, whitespace, a
// quote, a bracket or `:`.
const NAME_CHAR = String.raw`[^\\/\s"'` + '`' + String.raw`()<>[\]{}:]`
const NAME = `${NAME_CHAR}{1,255}`
// A Windows profile name may contain spaces (`C:\Users\jane doe`). A name
// with spaces is only taken when a separator or closing quote follows, so a
// bare `C:\Users\jane and more text` doesn't swallow the rest of the line.
const PROFILE_NAME = String.raw`(?:${NAME_CHAR}{1,64}(?: ${NAME_CHAR}{1,64}){1,4}(?=[\\/"'` + '`' + String.raw`])|${NAME})`

// Paths that contain a user's name, with what each is replaced by.
const LOCAL_PATH_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // WSL from Windows: \\wsl$\Ubuntu\home\jane or \\wsl.localhost\Ubuntu\home\jane.
  [new RegExp(String.raw`[\\/]{2}wsl(?:\$|\.localhost)[\\/][^\\/\s]{1,255}[\\/]home[\\/]${NAME}`, 'gi'), '~'],
  // Other UNC paths, \\server\share\folder and \\?\UNC\server\share\folder:
  // the server, the share and the folder under it (often a user's name). Only
  // backslashes, so URLs (//host/path) are left alone. Not \\?\C:\ or \\.\pipe.
  [new RegExp(String.raw`\\\\(?:\?\\UNC\\)?(?![?.]\\)[^\\/\s"'<>|*:]{1,255}\\[^\\/\s"'<>|*:]{1,255}(?:\\${NAME})?`, 'gi'), '<unc>'],
  // Windows profiles, with either slash (stack traces use file:///C:/Users/...),
  // including the legacy location and \\?\C:\Users. Before the POSIX pattern,
  // so `C:/Users/jane` is not matched as `/Users/jane`.
  // Separators may be doubled, as in inspected objects (`'C:\\Users\\jane'`).
  [new RegExp(String.raw`\b[A-Za-z]:(?:\\{1,2}|/)(?:Users|Documents and Settings)(?:\\{1,2}|/)${PROFILE_NAME}`, 'gi'), '~'],
  // A Windows profile from WSL (/mnt/c/Users), Git Bash (/c/Users) or Cygwin
  // (/cygdrive/c/Users).
  [new RegExp(String.raw`(?<![\w.-])(?:\/mnt|\/cygdrive)?\/[A-Za-z]\/(?:Users|Documents and Settings)\/${NAME}`, 'gi'), '~'],
  // macOS and Linux homes.
  [new RegExp(String.raw`(?<![\w.-])\/(?:Users|home)\/${NAME}`, 'g'), '~'],
]

// Machine and domain names too generic to identify anyone. Replacing them
// would only garble messages.
const GENERIC_NAMES = new Set(['localhost', 'workgroup'])

function escapeRegExp(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)
}

// The distinct values at least minLength long, longest first, so that
// `jane-pc.corp.example` is replaced before `jane-pc`.
function unique(values: Array<string | undefined>, minLength: number): string[] {
  const kept = new Set<string>()
  for (const value of values) {
    const trimmed = value?.trim() ?? ''
    if (trimmed.length >= minLength && !GENERIC_NAMES.has(trimmed.toLowerCase())) kept.add(trimmed)
  }

  return [...kept].sort((a, b) => b.length - a.length)
}

function safely<T>(read: () => T): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

/**
 * The ways this user's home directory appears in text: as it is, with
 * forward slashes (file URLs on Windows), URL-encoded (`jane%20doe`), and
 * with doubled backslashes (inspected objects).
 */
function homeDirForms(home: string): string[] {
  if (home.length <= 1) return []
  const forward = home.replaceAll('\\', '/')
  return unique([home, forward, encodeURI(forward), home.replaceAll('\\', '\\\\')], 2)
}

/**
 * Replace the user's home directory and name, and this machine's name, in
 * free text. Stack frames and file errors (ENOENT, EACCES) carry absolute
 * paths, which usually contain the user's name, and system errors can name
 * the machine.
 *
 * In order:
 * 1. This user's home directory, in any of its forms, becomes `~`.
 *    Case-insensitive on Windows, where paths are.
 * 2. Paths under a standard home location become `~`, which covers other
 *    users' homes: macOS and Linux, Windows profiles (names may contain
 *    spaces), WSL, Git Bash and Cygwin. UNC paths lose their server, share
 *    and the folder under it, which become `<unc>`.
 * 3. This machine's hostname and `COMPUTERNAME` become `<host>` and
 *    `USERDOMAIN` becomes `<domain>`, as whole words; names under 3
 *    characters, `localhost` and `WORKGROUP` are left alone.
 * 4. The username becomes `<user>` where it is a whole path segment (for
 *    example `D:\work\jane\repo`). Only in paths, because a username is often
 *    an ordinary word.
 */
export function redactLocalDetails(text: string): string {
  const {env} = process
  const flags = process.platform === 'win32' ? 'gi' : 'g'
  let result = text

  for (const home of homeDirForms(os.homedir())) {
    result = result.replaceAll(new RegExp(escapeRegExp(home), flags), '~')
  }

  for (const [pattern, replacement] of LOCAL_PATH_PATTERNS) {
    result = result.replaceAll(pattern, replacement)
  }

  const hostname = safely(() => os.hostname())
  const words: Array<[string[], string]> = [
    [unique([hostname, hostname?.split('.')[0], env.COMPUTERNAME, env.LOGONSERVER?.replaceAll(/^\\+/g, '')], 3), '<host>'],
    [unique([env.USERDNSDOMAIN, env.USERDOMAIN], 3), '<domain>'],
  ]
  for (const [values, replacement] of words) {
    for (const value of values) {
      result = result.replaceAll(new RegExp(String.raw`(?<![\w-])${escapeRegExp(value)}(?![\w-])`, 'gi'), replacement)
    }
  }

  for (const name of unique([safely(() => os.userInfo().username), env.USERNAME, env.USER], 2)) {
    result = result.replaceAll(new RegExp(String.raw`(?<=[\\/])${escapeRegExp(name)}(?=[\\/]|$|[\s"'` + '`' + String.raw`:)\]])`, flags), '<user>')
  }

  return result
}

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
 * Scrub free text from an error before it leaves the process: credentials
 * first, then the user's home directory and name and the machine's name. Text longer than 64 KB is cut to its first
 * 64 KB.
 */
export function scrubErrorText<T extends string | undefined>(text: T): T {
  if (typeof text !== 'string') return text
  if (text.length <= MAX_ERROR_TEXT_LENGTH) return redactLocalDetails(scrubCredentials(text)) as T

  const window = text.slice(0, MAX_ERROR_TEXT_LENGTH + SCRUB_MARGIN)
  const scrubbed = redactLocalDetails(scrubCredentials(window))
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
 * name and message), scrubbed of credentials and local details. Only the text is used, never the
 * error's other properties, because an HTTP error carries its request headers.
 * Scrubbing the Error object itself would print nothing useful: the scrubber
 * copies only enumerable properties, and `message` and `stack` are not.
 */
export function describeError(error: unknown): string {
  const text = error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error)
  return scrubErrorText(text)
}
