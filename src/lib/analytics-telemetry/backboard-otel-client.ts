import opentelemetry, {SpanStatusCode} from '@opentelemetry/api'
import {Resource} from '@opentelemetry/resources'
import {BatchSpanProcessor} from '@opentelemetry/sdk-trace-base'
import {NodeTracerProvider} from '@opentelemetry/sdk-trace-node'
import {SemanticResourceAttributes} from '@opentelemetry/semantic-conventions'
import debug from 'debug'

import {authorizationHeaders, createTraceExporter} from './otlp-trace-exporter.js'
import {
  CLIError,
  getToken,
  getVersion,
  isDev,
  isTelemetryEnabled,
  TelemetryData,
  telemetryDebug,
} from './telemetry-config.js'
import {describeError, scrubErrorText} from './telemetry-scrubbing.js'
import {apiErrorId, errorStatusCode} from './worker-payload.js'

// Module-level singleton for OTEL provider and processor
// This avoids conflicts with global OpenTelemetry registry
let isInitialized = false
let processor: BatchSpanProcessor | undefined
let provider: NodeTracerProvider

export default class BackboardOtelClient {
  /**
   * Get the BatchSpanProcessor (for backward compatibility)
   */
  async getProcessor(): Promise<BatchSpanProcessor | undefined> {
    await this.initialize()
    return processor
  }

  /**
   * Read the user's login and set up the exporter, once. Never throws: if
   * setup fails (the proxy URL isn't valid, say), no spans are sent.
   */
  async initialize(): Promise<void> {
    try {
      await this.ensureInitialized()
    } catch (error) {
      telemetryDebug('Could not set up OpenTelemetry, so no spans will be sent: %s', describeError(error))
    }
  }

  /**
   * Send telemetry data to Backboard (forwarded to Honeycomb) via OpenTelemetry
   */
  async send(data: TelemetryData): Promise<void> {
    await this.initialize()
    try {
      const tracer = opentelemetry.trace.getTracer('heroku-cli', getVersion())
      const span = tracer.startSpan('node_app_execution')
      telemetryDebug('Created span: node_app_execution')

      if (data instanceof Error) {
        const errorData = data as CLIError
        // Record a scrubbed copy, never the Error itself: recordException on
        // the raw error would export every field it carries, and the message
        // can contain credentials (URLs with ?token=, connection strings) and
        // paths under the home directory.
        // `code` is kept so ECONNRESET and friends do not collapse to "Error".
        const message = scrubErrorText(errorData.message)
        const stack = scrubErrorText(errorData.stack)
        telemetryDebug('Honeycomb payload (error): %O', {
          cliRunDuration: errorData.cliRunDuration,
          code: errorData.code,
          message,
          name: errorData.name,
          stack,
        })
        span.recordException({
          code: errorData.code,
          message,
          name: errorData.name,
          stack,
        })
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message,
        })
        // Only SIGINT errors carry this, so other errors leave it unset rather
        // than reporting a guess.
        if (typeof errorData.context?.isTTY === 'boolean') {
          span.setAttribute('heroku_client.is_tty', errorData.context.isTTY)
        }

        const statusCode = errorStatusCode(errorData)
        if (statusCode !== undefined) span.setAttribute('heroku_client.status_code', statusCode)
        const id = apiErrorId(errorData)
        if (id !== undefined) span.setAttribute('heroku_client.api_error_id', id)

        telemetryDebug('Recorded exception in span: %s', message)
      } else {
        telemetryDebug('Honeycomb payload (telemetry): %O', {
          cliRunDuration: data.cliRunDuration,
          command: data.command,
          commandRunDuration: data.commandRunDuration,
          exitCode: data.exitCode,
          exitState: data.exitState,
          isTTY: data.isTTY,
          lifecycleHookCompletion: data.lifecycleHookCompletion,
          os: data.os,
          version: data.version,
        })
        span.setAttribute('heroku_client.command', data.command)
        span.setAttribute('heroku_client.os', data.os)
        span.setAttribute('heroku_client.version', data.version)
        span.setAttribute('heroku_client.exit_code', data.exitCode)
        span.setAttribute('heroku_client.exit_state', data.exitState)
        span.setAttribute('heroku_client.cli_run_duration', data.cliRunDuration)
        span.setAttribute('heroku_client.command_run_duration', data.commandRunDuration)
        span.setAttribute('heroku_client.lifecycle_hook.init', data.lifecycleHookCompletion.init)
        span.setAttribute('heroku_client.lifecycle_hook.prerun', data.lifecycleHookCompletion.prerun)
        span.setAttribute('heroku_client.lifecycle_hook.postrun', data.lifecycleHookCompletion.postrun)
        span.setAttribute('heroku_client.lifecycle_hook.command_not_found', data.lifecycleHookCompletion.command_not_found)
        span.setAttribute('heroku_client.is_tty', data.isTTY === true)
        telemetryDebug('Set span attributes for command: %s (duration: %dms)', data.command, data.cliRunDuration)
      }

      span.end()
      telemetryDebug('Span ended, flushing to exporter...')
      const processor = await this.getProcessor()
      if (!processor) {
        telemetryDebug('OpenTelemetry is not set up, so the span was not sent')
        return
      }

      await processor.forceFlush()
      telemetryDebug('Successfully flushed telemetry to Honeycomb')
    } catch (error) {
      telemetryDebug('Error sending telemetry to Honeycomb: %s', describeError(error))
      debug('could not send telemetry')
    }
  }

  /**
   * Ensure OpenTelemetry is initialized (lazy initialization)
   */
  private async ensureInitialized(): Promise<void> {
    if (isInitialized || !isTelemetryEnabled()) {
      return
    }

    telemetryDebug('Initializing OpenTelemetry...')
    isInitialized = true

    const resource = Resource
      .default()
      .merge(new Resource({
        [SemanticResourceAttributes.SERVICE_NAME]: 'heroku-cli',
        [SemanticResourceAttributes.SERVICE_VERSION]: undefined, // will be set later
      }))

    // Initialize without Sentry sampler initially (Sentry loaded lazily)
    provider = new NodeTracerProvider({
      resource,
    })
    telemetryDebug('NodeTracerProvider created')

    // eslint-disable-next-line unicorn/no-negated-condition
    const token = process.env.IS_HEROKU_TEST_ENV !== 'true' ? await getToken() : ''
    const headers = authorizationHeaders(token)

    const url = isDev ? 'https://backboard.staging.herokudev.com/otel/v1/traces' : 'https://backboard.heroku.com/otel/v1/traces'
    telemetryDebug('OTLP exporter endpoint: %s', url)

    const exporter = createTraceExporter(url, headers)

    processor = new BatchSpanProcessor(exporter)
    provider.addSpanProcessor(processor)
    telemetryDebug('BatchSpanProcessor added to provider')

    // Register the provider to make it the global tracer provider
    // We don't use Sentry context manager here to avoid loading Sentry upfront
    provider.register()
    telemetryDebug('OpenTelemetry provider registered globally')
  }
}
