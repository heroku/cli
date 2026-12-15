import {CREDENTIAL_PATTERNS, PII_PATTERNS, Scrubber} from '@heroku/js-blanket'
import os from 'node:os'

let credentialScrubber: Scrubber | undefined
let errorTextScrubber: Scrubber | undefined

// A character of a name in a path: anything but a separator, whitespace, a
// quote, a bracket or `:`.
const NAME_CHAR = String.raw`[^\\/\s"'` + '`' + String.raw`()<>[\]{}:]`
const NAME = `${NAME_CHAR}{1,255}`
// A Windows profile name may contain spaces (`C:\Users\jane doe`). A name
// with spaces is only taken when a separator or closing quote follows, so a
// bare `C:\Users\jane and more text` doesn't swallow the rest of the line.
// A server or share name in a UNC path. Not `~`, which an earlier step left
// for the home directory (`file://~/a.js`).
const UNC_PART = String.raw`(?!~[\\/])[^\\/\s"'<>|*:]{1,255}`
// A separator in a UNC path: either slash, doubled in inspected objects
// (`'\\\\srv\\share'`).
const UNC_SEP = String.raw`[\\/]{1,2}`
const PROFILE_NAME = String.raw`(?:${NAME_CHAR}{1,64}(?: ${NAME_CHAR}{1,64}){1,4}(?=[\\/"'` + '`' + String.raw`])|${NAME})`

// Paths that contain a user's name, with what each is replaced by.
const LOCAL_PATH_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // WSL from Windows: \\wsl$\Ubuntu\home\jane or \\wsl.localhost\Ubuntu\home\jane.
  [new RegExp(String.raw`[\\/]{2}wsl(?:\$|\.localhost)[\\/][^\\/\s]{1,255}[\\/]home[\\/]${NAME}`, 'gi'), '~'],
  // Other UNC paths, \\server\share\... and \\?\UNC\server\share\...,
  // whole: a user's name can sit at any depth (\\srv\c$\Users\jane,
  // \\srv\dfs\home\jane). Backslashes may be doubled and later separators
  // may be forward slashes. Not \\?\C:\ or \\.\pipe, nor the rest of one
  // (`\\pipe\\x` in `\\\\.\\pipe\\x`), nor a path with doubled backslashes
  // (`C:\\Users`, `src\\lib`).
  [new RegExp(String.raw`(?<![\w.?:\\])(?:\\\\){1,2}(?:\?${UNC_SEP}UNC${UNC_SEP})?(?![?.]\\)${UNC_PART}${UNC_SEP}${UNC_PART}(?:${UNC_SEP}${NAME})*`, 'gi'), '<unc>'],
  // The same starting with forward slashes (//srv/share/..., file://srv/share/...,
  // file:////srv/share/..., smb://srv/share/...). Not after another `:` or
  // word character, so URLs (https://host/path) are left alone, and not
  // `///`, the start of a local file URL.
  [new RegExp(String.raw`(?:(?<=\bfile:)(?:\/\/)?|(?<=\bsmb:)|(?<![\w:/]))\/\/${UNC_PART}${UNC_SEP}${UNC_PART}(?:${UNC_SEP}${NAME})*`, 'gi'), '<unc>'],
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

// Machine, domain and user names too generic to identify anyone. Replacing
// them would only garble messages: a user named `node` or `app` (common in
// containers) would turn `/usr/local/bin/node` into `/usr/local/bin/<user>`.
const GENERIC_NAMES = new Set([
  'admin', 'administrator', 'app', 'localhost', 'node', 'root', 'runner', 'runneradmin', 'ubuntu', 'user', 'workgroup',
])

function escapeRegExp(text: string): string {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)
}

// What follows `@` in an email address that the PII scrubber matches: a
// domain ending in a top-level label of letters, as in js-blanket's pattern.
const EMAIL_DOMAIN_AHEAD = String.raw`(?=[A-Za-z0-9.-]{0,253}\.[A-Za-z]{2,63}\b)`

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
function homeDirForms(homedir: string): string[] {
  const home = homedir.replace(/[\\/]+$/, '')
  // Skip a root home (`/`, `C:\`), which would match every absolute path.
  if (home.length <= 1 || /^[A-Za-z]:$/.test(home)) return []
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
 *    spaces), WSL, Git Bash and Cygwin. UNC paths become `<unc>`.
 * 3. This machine's hostname and `COMPUTERNAME` become `<host>` and
 *    `USERDOMAIN` becomes `<domain>`, as whole words, except in the domain
 *    of an email address or after `.` (`api.heroku.com`); names under 3
 *    characters and generic names (`localhost`, `WORKGROUP`) are left alone.
 * 4. The username becomes `<user>` where it is a whole path segment (for
 *    example `D:\work\jane\repo`) or before `@<host>` (`jane@JANE-PC`). Not
 *    elsewhere, because a username is often an ordinary word; names under 3
 *    characters and generic account names (`node`, `app`, `root`) are left
 *    alone.
 */
export function redactLocalDetails(text: string): string {
  const {env} = process
  const flags = process.platform === 'win32' ? 'gi' : 'g'
  let result = text

  // Only up to a separator or the end of the name, so a home of /home/jane
  // doesn't turn /home/janet into ~t.
  for (const home of homeDirForms(safely(() => os.homedir()) ?? '')) {
    result = result.replaceAll(new RegExp(`${escapeRegExp(home)}(?!${NAME_CHAR})`, flags), '~')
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
      // Not in the domain of an email address, so the address stays whole for
      // the PII scrubber (`jane@contoso.com`, not `jane@<domain>.com`). Still
      // after `@` when no email domain follows (`jane@JANE-PC`, as in ssh
      // and git errors). A single label is also not matched after `.`, so a
      // domain of `heroku` leaves `api.heroku.com` alone; a dotted name still
      // is (`<host>.corp.example`).
      const notAfter = value.includes('.') ? String.raw`(?<![\w-])` : String.raw`(?<![\w.-])`
      const notEmail = String.raw`(?:(?<![\w.%+-]@)|(?!${EMAIL_DOMAIN_AHEAD}))`
      result = result.replaceAll(new RegExp(String.raw`${notAfter}${notEmail}${escapeRegExp(value)}(?![\w-])`, 'gi'), replacement)
    }
  }

  for (const name of unique([safely(() => os.userInfo().username), env.USERNAME, env.USER], 3)) {
    const user = escapeRegExp(name)
    result = result
      .replaceAll(new RegExp(String.raw`(?<=[\\/])${user}(?=[\\/]|$|[\s"'` + '`' + String.raw`:)\]])`, flags), '<user>')
      // The user at this machine or domain (`jane@<host>`, as in ssh errors).
      .replaceAll(new RegExp(String.raw`(?<![\w.%+-])${user}(?=@<(?:host|domain)>)`, flags), '<user>')
  }

  return result
}

// Error text is scrubbed in the command's process before the worker is
// spawned, and scrubbing time grows with length (about 130 ms per MB), so
// longer text is cut. A credential that crosses the cut no longer matches its
// pattern and would be sent partly in the clear, so the scrubbed window is
// longer than what is kept by more than the longest credential the patterns
// match (16 KB). Redaction can shorten the text a lot (every home path becomes
// `~`), so when too little is left a window of MAX_SCRUB_WINDOW is scrubbed.
const MAX_ERROR_TEXT_LENGTH = 64 * 1024
const SCRUB_MARGIN = 16 * 1024
const MAX_SCRUB_WINDOW = 2 * (MAX_ERROR_TEXT_LENGTH + SCRUB_MARGIN)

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

// Credentials and personal data (email addresses, phone numbers), the same
// patterns the Sentry scrubber applies, so Honeycomb gets them scrubbed too.
function scrubSensitiveText(text: string): string {
  errorTextScrubber ??= new Scrubber({patterns: [...CREDENTIAL_PATTERNS, ...PII_PATTERNS]})
  return redactLocalDetails(errorTextScrubber.scrub(text).data)
}

/**
 * Scrub free text from an error before it leaves the process: credentials
 * and personal data such as email addresses first, then the user's home
 * directory and name and the machine's name. Text longer than 64 KB after
 * scrubbing is cut to its first 64 KB.
 */
export function scrubErrorText<T extends string | undefined>(text: T): T {
  if (typeof text !== 'string') return text
  if (text.length <= MAX_ERROR_TEXT_LENGTH) return scrubSensitiveText(text) as T

  let end = MAX_ERROR_TEXT_LENGTH + SCRUB_MARGIN
  let scrubbed = scrubSensitiveText(text.slice(0, end))
  // Redaction shortened the text so much that too little would be kept:
  // scrub a longer window.
  if (end < text.length && scrubbed.length - SCRUB_MARGIN < MAX_ERROR_TEXT_LENGTH) {
    end = Math.min(text.length, MAX_SCRUB_WINDOW)
    scrubbed = scrubSensitiveText(text.slice(0, end))
  }

  // All of the text was scrubbed, so any cut is safe.
  if (end >= text.length) {
    return (scrubbed.length <= MAX_ERROR_TEXT_LENGTH ? scrubbed : `${scrubbed.slice(0, MAX_ERROR_TEXT_LENGTH)} [truncated]`) as T
  }

  // Otherwise only a credential cut at the window's end can escape scrubbing.
  // It starts at most SCRUB_MARGIN before that end, and nothing in it is
  // redacted (tokens hold no paths or names), so it lies within the last
  // SCRUB_MARGIN of the scrubbed text, which is dropped.
  const keep = Math.max(0, Math.min(MAX_ERROR_TEXT_LENGTH, scrubbed.length - SCRUB_MARGIN))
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

/** Where a stack frame's file is, as {@link cliFramePath} classifies it. */
export type FrameLocation
  = | {kind: 'cli', path: string}
  | {kind: 'external'}
  | {kind: 'package', path: string}
  | {kind: 'runtime'}

// Backslashes become slashes, a file URL's scheme goes, and so does the slash
// before a drive letter or `~` that a file URL leaves (`/C:/Users`, `/~/x`).
function toFramePath(file: string): string {
  return file.replaceAll('\\', '/').replace(/^file:\/\//i, '').replace(/^\/(?=[a-z]:\/|~\/)/i, '')
}

/** The directories {@link cliFramePath} matches a frame's path against. */
export interface FrameRoots {
  /** The CLI's install root. */
  cli: string[]
  /** `node_modules/` in the CLI's data directory, where `plugins:install` puts plugins. */
  plugins: string[]
}

// A directory as a frame path starts with it, ending in a slash: as given,
// and as the CLI scrubs it (`~/...`). The filesystem root and an empty path
// match nothing.
function rootPrefixes(root: string, subdirectory = ''): string[] {
  const prefixes = new Set<string>()
  for (const form of [root, redactLocalDetails(root)]) {
    const base = toFramePath(form).replace(/\/+$/, '')
    if (base) prefixes.add(`${base}${subdirectory}/`)
  }

  return [...prefixes]
}

/**
 * The directories to match frames against, for {@link cliFramePath}. Build
 * them once per event, not per frame: scrubbing a directory reads the
 * machine's details. Without a data directory, no frame counts as an
 * installed plugin.
 */
export function frameRoots(cliRoot: string, dataDir?: string): FrameRoots {
  return {cli: rootPrefixes(cliRoot), plugins: dataDir ? rootPrefixes(dataDir, '/node_modules') : []}
}

// The rest of the path after the first prefix it starts with. Case is
// ignored, as Windows does. The same stretch of both paths is compared, so a
// character whose lower case has a different length can't shift where the
// rest starts.
function pathUnder(framePath: string, prefixes: string[]): string | undefined {
  const prefix = prefixes.find(p => framePath.slice(0, p.length).toLowerCase() === p.toLowerCase())
  return prefix === undefined ? undefined : framePath.slice(prefix.length)
}

/**
 * Where a stack frame's file is:
 * - `cli`: inside the CLI's install root, with its path relative to the root
 *   (`dist/commands/apps/info.js`, `node_modules/@oclif/core/lib/main.js`).
 * - `package`: in a plugin the user installed, under the data directory's
 *   `node_modules/`, with its path from `node_modules/` on
 *   (`node_modules/@heroku-cli/plugin-x/lib/x.js`). What follows
 *   `node_modules/` is package names and their files.
 * - `external`: anywhere else, such as a plugin the user linked from their
 *   own code, or that plugin's dependencies. Its path can name the user or
 *   their private packages.
 * - `runtime`: Node itself (`node:internal/...`) or a name with no directory
 *   (`<anonymous>`).
 *
 * The CLI's own errors had their stacks scrubbed before they reached the
 * worker, so the directories are matched in their scrubbed form (`~/...`)
 * too. A path with a `..` segment is external: it could climb out of the
 * root or the package.
 */
export function cliFramePath(file: string, roots: FrameRoots): FrameLocation {
  if (file.startsWith('node:') || !/[/\\]/.test(file)) return {kind: 'runtime'}

  const framePath = toFramePath(file)
  if (framePath.split('/').includes('..')) return {kind: 'external'}

  const cliPath = pathUnder(framePath, roots.cli)
  if (cliPath !== undefined) return {kind: 'cli', path: cliPath}

  const pluginPath = pathUnder(framePath, roots.plugins)
  if (pluginPath !== undefined) return {kind: 'package', path: `node_modules/${pluginPath}`}

  return {kind: 'external'}
}
