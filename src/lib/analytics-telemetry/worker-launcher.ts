import {spawn, type StdioOptions} from 'node:child_process'
import {
  closeSync, fchmodSync, mkdirSync, openSync, rmSync, statSync,
} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

import {
  getCacheDir, getUserOptOutReason, getVersion, telemetryDebug, type WorkerData,
} from './telemetry-config.js'
import {describeError} from './telemetry-scrubbing.js'
import {handOffPayload, payloadDir, type WorkerEnvelope} from './worker-handoff.js'
import {toSerializedPayload} from './worker-payload.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const DEFAULT_WORKER_PATH = path.join(__dirname, '..', '..', '..', 'dist', 'lib', 'analytics-telemetry', 'telemetry-worker.js')

/** Name of the file, in the CLI's cache directory, that workers log to under DEBUG. */
export const WORKER_LOG_FILE = 'telemetry-worker.log'

/** The worker log starts over once it is larger than this. */
export const MAX_WORKER_LOG_BYTES = 1024 * 1024

export interface SpawnTelemetryWorkerOptions {
  /** Worker script to run. Tests point this at a stub. */
  workerPath?: string
}

/**
 * Serialize data for the telemetry worker.
 *
 * Every payload is wrapped in a WorkerEnvelope. The worker relies on this
 * shape unconditionally — see parseWorkerEnvelope in worker-handoff.ts.
 */
export function serializeTelemetryData(data: WorkerData): string {
  const envelope: WorkerEnvelope = {cliVersion: getVersion(), payload: toSerializedPayload(data)}
  return JSON.stringify(envelope)
}

/**
 * When heroku:analytics debugging is on, open the worker log in the CLI's
 * cache directory for appending, so workers' output survives the CLI exiting.
 * Without a cache directory, a worker's output is discarded. Workers never write to the
 * CLI's stderr: one that outlives the CLI would print over the user's prompt.
 * Only the current user can read the log; it starts over past 1 MB.
 */
function openWorkerLog(): number | undefined {
  const logDir = getCacheDir()
  if (!telemetryDebug.enabled || !logDir) return undefined
  try {
    mkdirSync(logDir, {recursive: true})
    const file = path.join(logDir, WORKER_LOG_FILE)
    let flags = 'a'
    try {
      if (statSync(file).size > MAX_WORKER_LOG_BYTES) flags = 'w'
    } catch {
      // No log yet.
    }

    const fd = openSync(file, flags, 0o600)
    // openSync only sets the mode on a file it creates, so tighten a log that
    // already existed. Windows ignores most of the mode.
    try {
      fchmodSync(fd, 0o600)
    } catch {
      // Keep logging with the file's current mode.
    }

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
 * The payload is handed over in the worker's environment, or in a file in the
 * CLI's cache directory when it is large, so it is delivered when spawn() returns and the CLI never
 * waits on the worker. (A stdin pipe made the CLI wait on Windows until the
 * worker had started and read it.)
 */
export function spawnTelemetryWorker(data: WorkerData, options: SpawnTelemetryWorkerOptions = {}): void {
  // The signal handlers in bin/run.js are set up before the init hook reads
  // config.json, so check the user's opt-outs again here, where every send
  // starts.
  const optOut = getUserOptOutReason()
  if (optOut) {
    telemetryDebug('Telemetry disabled (%s): not starting a worker', optOut)
    return
  }

  let logFd: number | undefined
  let payloadFile: string | undefined
  // A worker that never started leaves its payload file behind.
  const removePayloadFile = () => {
    if (payloadFile) rmSync(payloadFile, {force: true})
  }

  try {
    // Serialize before spawning so a payload that cannot be serialized never
    // starts a worker.
    const {args, env} = handOffPayload(serializeTelemetryData(data), process.env, payloadDir(getCacheDir()))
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
