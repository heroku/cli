/* eslint-disable n/no-process-exit, unicorn/no-process-exit */
/**
 * Telemetry worker process - runs in background to send telemetry data
 * This runs as a separate process to avoid blocking the main CLI
 *
 * Only light modules are imported up front, so the worker reads its payload
 * (and deletes a payload file) before it loads the telemetry clients.
 */

import {
  CLIError, setDataDir, setVersion, TelemetryData, telemetryDebug,
} from './telemetry-config.js'
import {
  parseWorkerEnvelope, PAYLOAD_DIR_ENV, readWorkerInput, sweepStalePayloadFiles,
} from './worker-handoff.js'

// Maximum lifetime of the worker, so it never lingers on a slow network or
// any other failure. Sends normally finish well within it.
const MAX_WORKER_LIFETIME_MS = 10_000

setTimeout(() => {
  telemetryDebug('Worker timeout reached after %dms, force exiting', MAX_WORKER_LIFETIME_MS)
  process.exit(0)
}, MAX_WORKER_LIFETIME_MS)

async function main(): Promise<void> {
  const input = readWorkerInput()
  // Delete payload files that workers which died before reading them left.
  // Every worker sweeps, since the directory is the CLI's own and small.
  const payloadDir = process.env[PAYLOAD_DIR_ENV]
  if (payloadDir) sweepStalePayloadFiles(payloadDir)
  if (input === undefined) throw new Error('No telemetry payload')

  const envelope = parseWorkerEnvelope(input)
  // Restore the CLI version in this worker's module scope so any client
  // that lazily reads getVersion() (Sentry.init, OTEL tracer) sees the
  // real version instead of 'unknown'. Must happen before the first
  // client import below.
  setVersion(envelope.cliVersion)
  setDataDir(envelope.dataDir)
  const parsed = envelope.payload

  // Check if this is Herokulytics data using explicit type discriminator
  if (parsed._type === 'herokulytics') {
    // The prerun hook copied the config fields the client needs into the
    // payload, so the CLI's config isn't loaded a second time here. A payload
    // without them came from an older CLI's hook, in the moment an upgrade
    // replaced the CLI's files.
    if (!parsed.config) {
      telemetryDebug('Herokulytics payload has no config: not sending')
      return
    }

    const {default: BackboardHerokulyticsClient} = await import('./backboard-herokulytics-client.js')
    const client = new BackboardHerokulyticsClient(parsed.config)

    await client.send({Command: parsed.Command})
    return
  }

  // Otherwise, handle OTEL/Sentry telemetry data
  // If the data is an error, reconstruct it as an Error instance
  let telemetryData: TelemetryData = parsed
  if (parsed._type === 'error') {
    const error = new Error(parsed.message) as CLIError
    error.name = parsed.name
    error.stack = parsed.stack
    // Copy over additional properties
    Object.assign(error, parsed)
    telemetryData = error
  }

  // Send telemetry (this will initialize OpenTelemetry and Sentry if needed)
  const {telemetryManager} = await import('./telemetry-manager.js')
  await telemetryManager.sendTelemetry(telemetryData)
}

// Errors are silent: telemetry must not affect the user.
process.on('uncaughtException', () => process.exit(1))
process.on('unhandledRejection', () => process.exit(1))

// Exit as soon as the send is done, rather than waiting on the timer.
try {
  await main()
  process.exit(0)
} catch {
  process.exit(1)
}
