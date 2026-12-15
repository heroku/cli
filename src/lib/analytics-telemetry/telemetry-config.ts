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
