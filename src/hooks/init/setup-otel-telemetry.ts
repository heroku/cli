import {Hook} from '@oclif/core/hooks'

const performance_analytics: Hook<'init'> = async function (options) {
  const {
    getTelemetryDisabledReason, isTelemetryEnabled, loadConfigFileOptOut, setCacheDir, telemetryDebug,
  } = await import('../../lib/analytics-telemetry/telemetry-config.js')

  // skipAnalytics in config.json turns off all telemetry. Read it once, here,
  // so every later hook's isTelemetryEnabled() sees it and no worker starts.
  if (isTelemetryEnabled()) {
    loadConfigFileOptOut(this.config.dataDir, this.config.configDir)
  }

  if (!isTelemetryEnabled()) {
    const reason = getTelemetryDisabledReason()
    telemetryDebug('Telemetry disabled (%s): skipping init hook, not setting up telemetry object', reason)
    return
  }

  telemetryDebug('Telemetry enabled: init hook setting up telemetry object for command')
  // Workers log here under debugging, and large payloads are handed over here.
  setCacheDir(this.config.cacheDir)

  const {telemetryManager} = await import('../../lib/analytics-telemetry/telemetry-manager.js')
  const globalAny = globalThis as any
  globalAny.cliTelemetry = telemetryManager.setupTelemetry(this.config, options)
}

export default performance_analytics
