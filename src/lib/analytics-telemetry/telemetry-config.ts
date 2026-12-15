import debug from 'debug'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
/** The CLI's root directory, the one with its package.json. */
export const CLI_ROOT = path.resolve(__dirname, '../../..')
const root = path.join(CLI_ROOT, 'package.json')

// Debug instance for telemetry operations
export const telemetryDebug = debug('heroku:analytics')
telemetryDebug.color = '147'

// Environment flags
export const isDev = process.env.IS_DEV_ENVIRONMENT === 'true'

// Cached values
let version: string | undefined
let cachedToken: string | undefined
let cacheDir: string | undefined
let configFileOptOut = false

/** Values that turn an opt-out variable on, compared case-insensitively. */
const OPT_OUT_VALUES = new Set(['1', 'true', 'yes'])

/**
 * Whether an opt-out environment variable is on: `1`, `true` or `yes`, in any
 * case. Anything else, including unset, empty and `0`, leaves telemetry on.
 */
export function isOptOutValue(value: string | undefined): boolean {
  return value !== undefined && OPT_OUT_VALUES.has(value.trim().toLowerCase())
}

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

/**
 * Compute duration from a start time to now
 */
export function computeDuration(cmdStartTime: number): number {
  const now = new Date()
  const cmdFinishTime = now.getTime()
  return cmdFinishTime - cmdStartTime
}

/**
 * Get the reason why telemetry is disabled (for logging purposes), or null
 * when it's enabled. The user's own opt-outs come first.
 */
export function getTelemetryDisabledReason(): null | string {
  const userOptOut = getUserOptOutReason()
  if (userOptOut) {
    return userOptOut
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
 * The CLI's cache directory, where telemetry workers log and large payloads
 * are handed over. Undefined until the init hook sets it.
 */
export function getCacheDir(): string | undefined {
  return cacheDir
}

/**
 * Get CLI version
 */
export function getVersion(): string {
  return version || 'unknown'
}

/**
 * Get which of the user's own opt-outs is on, or null. Unlike
 * getTelemetryDisabledReason, this leaves out the Windows and test-environment
 * gates, so it's the check to repeat right before anything is sent.
 */
export function getUserOptOutReason(): null | string {
  for (const name of ['DISABLE_TELEMETRY', 'DO_NOT_TRACK', 'HEROKU_SKIP_ANALYTICS']) {
    if (isOptOutValue(process.env[name])) {
      return `${name}=${process.env[name]}`
    }
  }

  if (configFileOptOut) {
    return 'skipAnalytics is true in config.json'
  }

  return null
}

/**
 * Check if telemetry (Herokulytics, OpenTelemetry and Sentry) is enabled
 */
export function isTelemetryEnabled(): boolean {
  return getTelemetryDisabledReason() === null
}

/**
 * Read the `skipAnalytics` setting from the CLI's `config.json` (in the data
 * dir, or the config dir where older CLIs kept it), so the setting turns off
 * all telemetry, not just Herokulytics. Called once, by the init hook. A
 * missing or unreadable file leaves telemetry on.
 */
export function loadConfigFileOptOut(dataDir: string, configDir: string): void {
  configFileOptOut = false
  for (const dir of [dataDir, configDir]) {
    let text: string
    try {
      text = readFileSync(path.join(dir, 'config.json'), 'utf8')
    } catch {
      continue
    }

    try {
      configFileOptOut = JSON.parse(text)?.skipAnalytics === true
    } catch {
      telemetryDebug('Could not parse config.json, ignoring its skipAnalytics setting')
    }

    return
  }
}

/**
 * Set the CLI's cache directory (called once, by the init hook)
 */
export function setCacheDir(dir: string | undefined): void {
  cacheDir = dir
}

/**
 * Set CLI version (called once during setup)
 */
export function setVersion(v: string): void {
  version = v
}
