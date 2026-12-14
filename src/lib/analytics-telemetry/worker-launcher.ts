import {spawn, type StdioOptions} from 'node:child_process'
import {
  closeSync, mkdirSync, openSync, rmSync,
} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

import {getVersion, telemetryDebug, type WorkerData} from './telemetry-config.js'
import {describeError} from './telemetry-scrubbing.js'
import {handOffPayload} from './worker-handoff.js'
import {type SerializedWorkerData, toSerializedPayload} from './worker-payload.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const DEFAULT_WORKER_PATH = path.join(__dirname, '..', '..', '..', 'dist', 'lib', 'analytics-telemetry', 'telemetry-worker.js')

/** Name of the file, in the CLI's cache directory, that workers log to under DEBUG. */
export const WORKER_LOG_FILE = 'telemetry-worker.log'

let workerLogDir: string | undefined

// Envelope handed to the worker. The worker runs in a separate Node process,
// so module-level state in the command's process (e.g. the CLI version cached
// via setVersion) does not carry across. Fields the worker needs to re-hydrate
// before initializing clients belong here.
export interface WorkerEnvelope {
  cliVersion: string
  payload: SerializedWorkerData
}

export interface SpawnTelemetryWorkerOptions {
  /** Worker script to run. Tests point this at a stub. */
  workerPath?: string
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
 * Parse a worker envelope. Pure — no side effects.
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
 * Set the directory workers log to under DEBUG (the CLI's cache directory).
 * Without one, a worker's output is discarded.
 */
export function setWorkerLogDir(dir: string | undefined): void {
  workerLogDir = dir
}

/**
 * Under DEBUG, open the worker log for appending, so workers' output survives
 * the CLI exiting. Workers never write to the CLI's stderr: one that
 * outlives the CLI would print over the user's prompt.
 */
function openWorkerLog(): number | undefined {
  if (!process.env.DEBUG || !workerLogDir) return undefined
  try {
    mkdirSync(workerLogDir, {recursive: true})
    const file = path.join(workerLogDir, WORKER_LOG_FILE)
    const fd = openSync(file, 'a')
    telemetryDebug('Telemetry worker output goes to %s', file)
    return fd
  } catch (error) {
    telemetryDebug('Could not open the telemetry worker log: %s', describeError(error))
    return undefined
  }
}

/**
 * Spawn the telemetry worker in the background.
 *
 * The payload is handed over in the worker's environment, or in a temp file
 * when it is large, so it is delivered when spawn() returns and the CLI never
 * waits on the worker. (A stdin pipe made the CLI wait on Windows until the
 * worker had started and read it.)
 */
export function spawnTelemetryWorker(data: WorkerData, options: SpawnTelemetryWorkerOptions = {}): void {
  let logFd: number | undefined
  let payloadFile: string | undefined
  // A worker that never started leaves its payload file behind.
  const removePayloadFile = () => {
    if (payloadFile) rmSync(payloadFile, {force: true})
  }

  try {
    // Serialize before spawning so a payload that cannot be serialized never
    // starts a worker.
    const {args, env} = handOffPayload(serializeTelemetryData(data))
    payloadFile = args[0]
    logFd = openWorkerLog()
    const stdio: StdioOptions = ['ignore', logFd ?? 'ignore', logFd ?? 'ignore']
    const child = spawn(process.execPath, [options.workerPath ?? DEFAULT_WORKER_PATH, ...args], {
      detached: true,
      env,
      stdio,
      // On Windows, prevent console window from appearing
      windowsHide: true,
    })

    // A failed spawn is reported as an 'error' event, which would crash the
    // CLI if unhandled.
    child.on('error', error => {
      telemetryDebug('Telemetry worker failed: %s', describeError(error))
      try {
        removePayloadFile()
      } catch {}
    })

    // Detach from parent so it can exit immediately
    child.unref()
  } catch (error) {
    // Don't let telemetry errors affect the user
    telemetryDebug('Could not start the telemetry worker: %s', describeError(error))
    try {
      removePayloadFile()
    } catch {}
  } finally {
    // The worker has its own copy of the log's descriptor.
    try {
      if (logFd !== undefined) closeSync(logFd)
    } catch {}
  }
}
