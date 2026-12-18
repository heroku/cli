import type {Interfaces} from '@oclif/core'

import debug from 'debug'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
/** The CLI's root directory, the one with its package.json. */
export const CLI_ROOT = path.resolve(__dirname, '../../..')

// Debug instance for telemetry operations
export const telemetryDebug = debug('heroku:analytics')
telemetryDebug.color = '147'

// Environment flags
export const isDev = process.env.IS_DEV_ENVIRONMENT === 'true'

// Cached values
let version: string | undefined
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

  if (process.env.IS_HEROKU_TEST_ENV === 'true') {
    return 'IS_HEROKU_TEST_ENV=true'
  }

  return null
}

/**
 * The config APIClient gets. It takes a whole oclif Config, but to read the
 * stored login it uses only dataDir, and platform and version for its user
 * agent. The workers have just these fields, not a loaded Config. A test
 * checks that APIClient reads nothing else, so a @heroku-cli/command upgrade
 * that reads more fails it.
 */
export function apiClientConfig({dataDir, platform, version}: Partial<Pick<HerokulyticsConfigFields, 'dataDir'>> & Pick<HerokulyticsConfigFields, 'platform' | 'version'>): Interfaces.Config {
  const fields = {dataDir, platform, version} satisfies Partial<Pick<Interfaces.Config, 'dataDir' | 'platform' | 'version'>>
  return fields as Interfaces.Config
}

/**
 * The user's Heroku API token, or undefined if they aren't logged in. Reads
 * HEROKU_API_KEY or the stored login the way commands do, using the data
 * directory the worker was given. Loads @heroku-cli/command only when called.
 */
export async function getToken(): Promise<string | undefined> {
  try {
    const {APIClient} = await import('@heroku-cli/command')
    const heroku = new APIClient(apiClientConfig({dataDir: getDataDir(), platform: process.platform, version: getVersion()}))
    return await heroku.getAuth()
  } catch {
    return undefined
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
 * loaded config. The directories are resolved against the CLI's working
 * directory, because the worker that reads them runs in a different one. On
 * Windows that includes a path with no drive, such as `\x`, which is on the
 * drive of the working directory.
 */
export function herokulyticsConfigFields(config: Interfaces.Config): HerokulyticsConfigFields {
  return {
    cacheDir: path.resolve(config.cacheDir),
    configDir: path.resolve(config.configDir),
    dataDir: path.resolve(config.dataDir),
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

/**
 * Check if telemetry (Herokulytics, OpenTelemetry and Sentry) is enabled
 */
export function isTelemetryEnabled(): boolean {
  return getTelemetryDisabledReason() === null
}

/**
 * Set the CLI's cache directory (called once, by the init hook). Kept
 * absolute, because workers run in a different directory from the CLI.
 */
export function setCacheDir(dir: string | undefined): void {
  cacheDir = dir === undefined ? undefined : path.resolve(dir)
}

/**
 * Set the CLI's data directory (called once, by the init hook, or by a worker
 * from its payload). Kept absolute, because workers run in a different
 * directory from the CLI.
 */
export function setDataDir(dir: string | undefined): void {
  dataDir = dir === undefined ? undefined : path.resolve(dir)
}

/**
 * Set CLI version (called once during setup)
 */
export function setVersion(v: string): void {
  version = v
}
