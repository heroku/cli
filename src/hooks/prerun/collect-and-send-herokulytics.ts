import {Hook} from '@oclif/core/hooks'

const analytics: Hook<'prerun'> = async function (options) {
  const {
    getTelemetryDisabledReason, herokulyticsConfigFields, isTelemetryEnabled, telemetryDebug,
  } = await import('../../lib/analytics-telemetry/telemetry-config.js')

  // Use the consolidated telemetry check
  if (!isTelemetryEnabled()) {
    const reason = getTelemetryDisabledReason()
    telemetryDebug('Telemetry disabled (%s): skipping prerun hook, not sending Herokulytics for command: %s', reason, options.Command.id)
    return
  }

  telemetryDebug('Telemetry enabled: prerun hook spawning worker to send Herokulytics for command: %s', options.Command.id)
  const [{telemetryManager}, {spawnTelemetryWorker}] = await Promise.all([
    import('../../lib/analytics-telemetry/telemetry-manager.js'),
    import('../../lib/analytics-telemetry/worker-launcher.js'),
  ])
  const globalAny = globalThis as any

  // Only setup telemetry if not already initialized (avoid overwriting init hook data)
  if (globalAny.cliTelemetry) {
    // Update existing telemetry for regular commands
    globalAny.cliTelemetry.command = options.Command.id
    globalAny.cliTelemetry.isVersionOrHelp = false
    globalAny.cliTelemetry.lifecycleHookCompletion.prerun = true
  } else {
    globalAny.cliTelemetry = telemetryManager.setupTelemetry(this.config, options)
  }

  // Spawn background process to send herokulytics without blocking.
  // Serialize only the needed parts of Command (id and plugin info) and of
  // the config, so the worker doesn't have to load the config again.
  const herokulyticsData = {
    _type: 'herokulytics' as const,
    Command: {
      id: options.Command.id,
      plugin: options.Command.plugin
        ? {
          name: options.Command.plugin.name,
          version: options.Command.plugin.version,
        }
        : undefined,
    },
    config: herokulyticsConfigFields(this.config),
  }

  spawnTelemetryWorker(herokulyticsData)
}

export default analytics
