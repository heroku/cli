import {CREDENTIAL_PATTERNS, Scrubber} from '@heroku/js-blanket'
import debug from 'debug'
import {spawn} from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const root = path.resolve(__dirname, '../../../package.json')

// Debug instance for telemetry operations
export const telemetryDebug = debug('heroku:analytics')
telemetryDebug.color = '147'

// Environment flags
export const isDev = process.env.IS_DEV_ENVIRONMENT === 'true'

// Cached values
let version: string | undefined
let cachedToken: string | undefined
let credentialScrubber: Scrubber | undefined

export interface CLIError extends Error {
  _type?: 'error'
  body?: {
    id?: unknown
  }
  cliRunDuration?: number | string
  code?: string
  context?: {
    isTTY?: boolean
  }
  http?: {
    statusCode?: number
  }
  oclif?: {
    exit?: number
  }
  statusCode?: number
}

// Herokulytics data type
export interface HerokulyticsData {
  _type: 'herokulytics'
  argv: string[]
  Command: {
    id: string
    plugin?: {
      name: string
      version: string
    }
  }
}

export interface Telemetry {
  _type: 'otel'
  cliRunDuration: number
  command: string
  commandRunDuration: number
  exitCode: number
  exitState: string
  isTTY: boolean | undefined
  isVersionOrHelp: boolean
  lifecycleHookCompletion: {
    command_not_found: boolean
    init: boolean
    postrun: boolean
    prerun: boolean
  }
  os: string
  version: string
}

// Union type for data that can be sent to telemetry
export type TelemetryData = CLIError | Telemetry

export interface TelemetryGlobal {
  cliTelemetry?: Telemetry
  telemetrySent?: boolean
}

// All data types that can be sent via worker
export type WorkerData = HerokulyticsData | TelemetryData

// Envelope written to the worker's stdin. The worker runs in a separate
// Node process, so any module-level state in this file (e.g. the CLI
// version cached via setVersion) does not carry across. Fields the worker
// needs to re-hydrate before initializing clients belong here.
export interface WorkerEnvelope {
  cliVersion: string
  payload: SerializedWorkerData
}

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
 * Compute duration from a start time to now
 */
export function computeDuration(cmdStartTime: number): number {
  const now = new Date()
  const cmdFinishTime = now.getTime()
  return cmdFinishTime - cmdStartTime
}

/**
 * Get the reason why telemetry is disabled (for logging purposes)
 */
export function getTelemetryDisabledReason(): null | string {
  if (process.env.DISABLE_TELEMETRY === 'true') {
    return 'DISABLE_TELEMETRY=true'
  }

  if (process.platform === 'win32' && process.env.ENABLE_WINDOWS_TELEMETRY !== 'true') {
    return 'Windows platform requires ENABLE_WINDOWS_TELEMETRY=true'
  }

  if (process.env.IS_HEROKU_TEST_ENV === 'true') {
    return 'IS_HEROKU_TEST_ENV=true'
  }

  return null
}

/**
 * Get authentication token, cached to avoid recreating Config/APIClient
 * Lazy-loads @heroku-cli/command and @oclif/core/config to avoid loading them during CLI init
 */
export async function getToken(): Promise<string | undefined> {
  if (cachedToken !== undefined) {
    return cachedToken
  }

  try {
    const [{APIClient}, {Config}] = await Promise.all([
      import('@heroku-cli/command'),
      import('@oclif/core/config'),
    ])
    const config = new Config({root})
    const heroku = new APIClient(config)
    cachedToken = heroku.auth
    return cachedToken
  } catch {
    // If config initialization fails, return empty string
    cachedToken = ''
    return cachedToken
  }
}

/**
 * Get CLI version
 */
export function getVersion(): string {
  return version || 'unknown'
}

/**
 * Check if telemetry is enabled based on environment variables
 * Returns both the enabled status and a reason string for logging
 */
export function isTelemetryEnabled(): boolean {
  if (process.env.DISABLE_TELEMETRY === 'true') {
    return false
  }

  if (process.platform === 'win32' && process.env.ENABLE_WINDOWS_TELEMETRY !== 'true') {
    return false
  }

  if (process.env.IS_HEROKU_TEST_ENV === 'true') {
    return false
  }

  return true
}

/**
 * Serialize data for the telemetry worker.
 *
 * Every payload is wrapped in a WorkerEnvelope. The worker relies on this
 * shape unconditionally — see parseWorkerEnvelope.
 */
export function serializeTelemetryData(data: WorkerData): string {
  const envelope: WorkerEnvelope = {cliVersion: getVersion(), payload: toSerializedPayload(data)}
  return JSON.stringify(envelope)
}

// The user's home directory as it appears in paths: macOS and Linux homes,
// Windows profiles with either slash (stack traces use file:///C:/Users/...),
// and the legacy Windows location. The name is any run of characters up to
// the next separator, whitespace, quote or bracket.
const HOME_DIR_PATTERNS: readonly RegExp[] = [
  // Windows first, so `C:/Users/jane` is not matched as a POSIX `/Users/jane`.
  /\b[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/][^\\/\s"'`()<>[\]{}:]{1,255}/gi,
  /(?<![\w.-])\/(?:Users|home)\/[^/\s"'`()<>[\]{}:]{1,255}/g,
]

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

// Error text is scrubbed in the command's process before the worker is
// spawned, and scrubbing time grows with length (about 130 ms per MB), so
// longer text is cut. A credential that crosses the cut no longer matches its
// pattern and would be sent partly in the clear, so the scrubbed window is
// longer than what is kept by more than the longest credential the patterns
// match (16 KB).
const MAX_ERROR_TEXT_LENGTH = 64 * 1024
const SCRUB_MARGIN = 16 * 1024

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
function scrubStack(error: Error, scrubbedMessage: string): string | undefined {
  const {stack} = error
  if (typeof stack !== 'string') return stack

  const header = `${error.name}: ${error.message}`
  return stack.startsWith(header) && error.message
    ? `${error.name}: ${scrubbedMessage}${scrubErrorText(stack.slice(header.length))}`
    : scrubErrorText(stack)
}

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

function toSerializedPayload(data: WorkerData): SerializedWorkerData {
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

/**
 * Parse a worker envelope from stdin. Pure — no side effects.
 *
 * The caller is responsible for applying the envelope's cliVersion via
 * setVersion before any client (Sentry, OTEL) reads getVersion(). Keeping
 * the parse and the state hydration in the caller makes the ordering
 * visible at the call site.
 */
export function parseWorkerEnvelope(input: string): WorkerEnvelope {
  return JSON.parse(input) as WorkerEnvelope
}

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

/**
 * Set CLI version (called once during setup)
 */
export function setVersion(v: string): void {
  version = v
}

/**
 * Spawn telemetry worker process in background
 * This avoids blocking the main CLI process with telemetry overhead
 */
export function spawnTelemetryWorker(data: WorkerData): void {
  try {
    // Serialize before spawning so a payload that cannot be serialized never
    // leaves an orphaned worker waiting on stdin.
    const serialized = serializeTelemetryData(data)
    const workerPath = path.join(__dirname, '..', '..', '..', 'dist', 'lib', 'analytics-telemetry', 'telemetry-worker.js')
    const child = spawn(process.execPath, [workerPath], {
      detached: true,
      // Only inherit stderr when debugging to avoid keeping parent process alive
      stdio: ['pipe', 'ignore', process.env.DEBUG ? 'inherit' : 'ignore'],
      // On Windows, prevent console window from appearing
      windowsHide: true,
    })

    // A failed spawn or a worker that exits before reading its input is
    // reported as an 'error' event, which would crash the CLI if unhandled.
    child.on('error', error => telemetryDebug('Telemetry worker failed: %s', describeError(error)))
    child.stdin.on('error', error => telemetryDebug('Could not write to the telemetry worker: %s', describeError(error)))

    // Send data via stdin
    child.stdin.write(serialized)
    child.stdin.end()

    // Detach from parent so it can exit immediately
    child.unref()
  } catch {
    // Silently fail - don't let telemetry errors affect user experience
  }
}
