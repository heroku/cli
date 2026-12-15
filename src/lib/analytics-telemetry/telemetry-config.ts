import type {Interfaces} from '@oclif/core'

import debug from 'debug'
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
let dataDir: string | undefined

/** Values that turn an opt-out variable on, compared case-insensitively. */
const OPT_OUT_VALUES = new Set(['1', 'true', 'yes'])

/**
 * Whether an opt-out environment variable is on: `1`, `true` or `yes`, in any
 * case. Anything else, including unset, empty and `0`, leaves telemetry on.
 */
export function isOptOutValue(value: string | undefined): boolean {
  return value !== undefined && OPT_OUT_VALUES.has(value.trim().toLowerCase())
}

/** Values that clearly mean "don't opt out", so they aren't logged as unrecognized. */
const OPT_IN_VALUES = new Set(['', '0', 'false', 'no'])
const loggedIgnoredOptOuts = new Set<string>()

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

/**
 * The parts of the CLI's oclif config that the Herokulytics client reads.
 * The prerun hook copies them from its loaded config into the payload, so
 * the worker doesn't run Config.load() again: that loads the CLI's core
 * plugins and, on Windows, slowed the command it runs alongside.
 */
export interface HerokulyticsConfigFields {
  cacheDir: string
  configDir: string
  dataDir: string
  name: string
  platform: Interfaces.Config['platform']
  shell: string
  /** The value of HEROKU_SKIP_ANALYTICS, read by oclif's scopedEnvVar. */
  skipAnalyticsEnv?: string
  userAgent: string
  version: string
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
  config: HerokulyticsConfigFields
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
  for (const name of ['DISABLE_TELEMETRY', 'DO_NOT_TRACK']) {
    const value = process.env[name]
    if (isOptOutValue(value)) {
      return `${name}=${value}`
    }

    // Say so when a value that looks like an opt-out isn't one, such as "on".
    if (value !== undefined && !OPT_IN_VALUES.has(value.trim().toLowerCase()) && !loggedIgnoredOptOuts.has(`${name}=${value}`)) {
      loggedIgnoredOptOuts.add(`${name}=${value}`)
      telemetryDebug('Ignoring %s=%s: use 1, true or yes to turn telemetry off', name, value)
    }
  }

  const windowsReason = windowsOptOutReason()
  if (windowsReason) return windowsReason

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
 * The CLI's data directory, under which `plugins:install` puts plugins.
 * Undefined until the init hook sets it, or, in a worker, until the worker
 * reads it from its payload.
 */
export function getDataDir(): string | undefined {
  return dataDir
}

/**
 * Copy the config fields the Herokulytics client reads out of the CLI's
 * loaded config.
 */
export function herokulyticsConfigFields(config: Interfaces.Config): HerokulyticsConfigFields {
  return {
    cacheDir: config.cacheDir,
    configDir: config.configDir,
    dataDir: config.dataDir,
    name: config.name,
    platform: config.platform,
    shell: config.shell,
    skipAnalyticsEnv: config.scopedEnvVar('SKIP_ANALYTICS'),
    userAgent: config.userAgent,
    version: config.version,
  }
}

/**
 * Get CLI version
 */
export function getVersion(): string {
  return version || 'unknown'
}

/** Values of ENABLE_WINDOWS_TELEMETRY that still turn telemetry off on Windows. */
const WINDOWS_OPT_OUT_VALUES = new Set(['0', 'false', 'no'])

/**
 * Telemetry used to be off on Windows unless ENABLE_WINDOWS_TELEMETRY was
 * `true`. It's on by default now, but a user who set the variable to `false`,
 * `0` or `no` asked for it off, so on Windows those values still turn it off.
 * Any other value is ignored.
 */
function windowsOptOutReason(): string | undefined {
  const value = process.env.ENABLE_WINDOWS_TELEMETRY
  if (process.platform !== 'win32' || value === undefined) return

  if (WINDOWS_OPT_OUT_VALUES.has(value.trim().toLowerCase())) return `ENABLE_WINDOWS_TELEMETRY=${value}`

  if (!loggedIgnoredOptOuts.has(`ENABLE_WINDOWS_TELEMETRY=${value}`)) {
    loggedIgnoredOptOuts.add(`ENABLE_WINDOWS_TELEMETRY=${value}`)
    telemetryDebug('Ignoring ENABLE_WINDOWS_TELEMETRY=%s: telemetry is on by default on Windows; use DISABLE_TELEMETRY=1 to turn it off', value)
  }
}

/**
 * Check if telemetry (Herokulytics, OpenTelemetry and Sentry) is enabled
 */
export function isTelemetryEnabled(): boolean {
  return getTelemetryDisabledReason() === null
}

/**
 * Set the CLI's cache directory (called once, by the init hook)
 */
export function setCacheDir(dir: string | undefined): void {
  cacheDir = dir
}

/**
 * Set the CLI's data directory (called once, by the init hook, or by a worker
 * from its payload)
 */
export function setDataDir(dir: string | undefined): void {
  dataDir = dir
}

/**
 * Set CLI version (called once during setup)
 */
export function setVersion(v: string): void {
  version = v
}
