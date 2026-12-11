import {
  CREDENTIAL_PATTERNS, GDPR_FIELDS, HEROKU_FIELDS, PCI_FIELDS, PII_PATTERNS, Scrubber,
} from '@heroku/js-blanket'
import * as Sentry from '@sentry/node'

import {
  CLIError, describeError, getVersion, isDev, isTelemetryEnabled, scrubCredentials, telemetryDebug,
} from './telemetry-utils.js'

const SENTRY_DSN = 'https://76530569188e7ee2961373f37951d916@o4508609692368896.ingest.us.sentry.io/4508767754846208'

/**
 * Scrubber applied to every event before it leaves the process. Field names
 * catch structured values; patterns catch credentials and PII embedded in free
 * text (messages, stack frames, URLs). Credential patterns go first so a token
 * is replaced before the broader PII patterns see it.
 */
export function createSentryScrubber(): Scrubber {
  return new Scrubber({
    fields: [...HEROKU_FIELDS, ...GDPR_FIELDS, ...PCI_FIELDS],
    patterns: [...CREDENTIAL_PATTERNS, ...PII_PATTERNS],
  })
}

/**
 * Build the Sentry init options. Exported so the scrubbing behavior can be
 * tested without starting the SDK.
 */
export function buildSentryOptions(scrubber: Scrubber = createSentryScrubber()): Sentry.NodeOptions {
  return {
    beforeSend(event) {
      // The SDK fills server_name with the machine's hostname, which often
      // contains the user's name. It is not needed to triage CLI errors.
      delete event.server_name
      return scrubber.scrub(event).data
    },
    dsn: SENTRY_DSN,
    environment: isDev ? 'development' : 'production',
    // Breadcrumbs (console output, HTTP requests) can carry KEY=value text that
    // no pattern can reliably catch, so they are not collected at all.
    maxBreadcrumbs: 0,
    release: getVersion(),
    skipOpenTelemetrySetup: true, // needed since we have our own OTEL setup
    tracesSampleRate: 1, // needed to ensure we send OTEL data to Honeycomb
  }
}

export default class SentryClient {
  private client: ReturnType<typeof Sentry.init> | undefined
  private isInitialized = false
  private scrubber: Scrubber

  constructor() {
    this.scrubber = createSentryScrubber()
  }

  /**
   * Send error data to Sentry
   */
  async send(data: CLIError): Promise<void> {
    this.ensureInitialized()
    try {
      telemetryDebug('Sentry payload: %O', {
        code: data.code,
        message: scrubCredentials(data.message),
        name: data.name,
        stack: scrubCredentials(data.stack),
        statusCode: data.statusCode,
      })
      telemetryDebug('Capturing exception in Sentry: %s', scrubCredentials(data.message))
      Sentry.captureException(data)
      // ensures all events are sent to Sentry before exiting.
      await Sentry.flush()
      telemetryDebug('Successfully flushed error to Sentry')
    } catch (error) {
      telemetryDebug('Error sending to Sentry: %s', describeError(error))
    }
  }

  /**
   * Ensure Sentry is initialized (lazy initialization)
   */
  private ensureInitialized(): void {
    if (this.isInitialized || !isTelemetryEnabled()) {
      return
    }

    telemetryDebug('Initializing Sentry...')
    this.isInitialized = true

    this.client = Sentry.init(buildSentryOptions(this.scrubber))
    telemetryDebug('Sentry initialized (environment: %s, release: %s)', isDev ? 'development' : 'production', getVersion())
  }
}
