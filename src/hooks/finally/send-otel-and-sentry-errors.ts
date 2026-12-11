import {Hook} from '@oclif/core/hooks'

const finallyHook: Hook<'finally'> = async function (options) {
  // Only process if there was an error
  if (!options.error) {
    return
  }

  // Record every error via the telemetry worker; telemetry-manager decides Sentry vs Honeycomb-only.
  const {getTelemetryDisabledReason, isTelemetryEnabled, telemetryDebug} = await import('../../lib/analytics-telemetry/telemetry-config.js')

  // The debug lines below scrub the message in the command's process, so they
  // are only built when debug output is on.
  if (!isTelemetryEnabled()) {
    if (telemetryDebug.enabled) {
      const {scrubCredentials} = await import('../../lib/analytics-telemetry/telemetry-scrubbing.js')
      telemetryDebug('Telemetry disabled (%s): skipping finally hook, not sending error: %s', getTelemetryDisabledReason(), scrubCredentials(options.error.message))
    }

    return
  }

  const [{scrubCredentials}, {spawnTelemetryWorker}] = await Promise.all([import('../../lib/analytics-telemetry/telemetry-scrubbing.js'), import('../../lib/analytics-telemetry/worker-launcher.js')])
  if (telemetryDebug.enabled) {
    telemetryDebug('Telemetry enabled: finally hook spawning worker to send error: %s', scrubCredentials(options.error.message))
  }

  // Spawn background process to send error without blocking
  spawnTelemetryWorker(options.error)
}

export default finallyHook
