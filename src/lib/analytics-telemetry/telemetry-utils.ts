import debug from 'debug'
import {spawn} from 'node:child_process'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

import {describeError} from './telemetry-scrubbing.js'
import {type SerializedWorkerData, toSerializedPayload} from './worker-payload.js'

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
