import {spawn} from 'node:child_process'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

import {getVersion, telemetryDebug, type WorkerData} from './telemetry-config.js'
import {describeError} from './telemetry-scrubbing.js'
import {type SerializedWorkerData, toSerializedPayload} from './worker-payload.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Envelope written to the worker's stdin. The worker runs in a separate
// Node process, so module-level state in the command's process (e.g. the
// CLI version cached via setVersion) does not carry across. Fields the worker
// needs to re-hydrate before initializing clients belong here.
export interface WorkerEnvelope {
  cliVersion: string
  payload: SerializedWorkerData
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
