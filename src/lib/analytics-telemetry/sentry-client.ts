import {
  CREDENTIAL_PATTERNS, GDPR_FIELDS, HEROKU_FIELDS, PCI_FIELDS, PII_PATTERNS, Scrubber,
} from '@heroku/js-blanket'
import * as Sentry from '@sentry/node'

import {
  CLIError,
  getVersion,
  isDev,
  isTelemetryEnabled,
  telemetryDebug,
} from './telemetry-config.js'
import {describeError, redactLocalDetails, scrubErrorText} from './telemetry-scrubbing.js'
import {apiErrorId, errorStatusCode} from './worker-payload.js'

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
    beforeSend(event, hint) {
      // The SDK fills server_name with the machine's hostname, which often
      // contains the user's name. It is not needed to triage CLI errors.
      // includeServerName stops the SDK reading it; this is a second layer.
      delete event.server_name
      redactLocalDetailsInEvent(event)
      addErrorTags(event, hint.originalException)
      return scrubber.scrub(event).data
    },
    dsn: SENTRY_DSN,
    environment: isDev ? 'development' : 'production',
    includeServerName: false,
    // Breadcrumbs (console output, HTTP requests) can carry KEY=value text that
    // no pattern can reliably catch, so they are not collected at all.
    maxBreadcrumbs: 0,
    release: getVersion(),
    skipOpenTelemetrySetup: true, // needed since we have our own OTEL setup
    tracesSampleRate: 1, // needed to ensure we send OTEL data to Honeycomb
  }
}

/**
 * Tag the event with the HTTP status and the Heroku API error code, so issues
 * can be filtered and alerted on by them.
 */
function addErrorTags(event: Sentry.ErrorEvent, originalException: unknown): void {
  if (typeof originalException !== 'object' || originalException === null) return
  const error = originalException as CLIError
  const statusCode = errorStatusCode(error)
  const id = apiErrorId(error)
  if (statusCode !== undefined) event.tags = {...event.tags, status_code: statusCode}
  if (id !== undefined) event.tags = {...event.tags, api_error_id: id}
}

/**
 * Replace the user's home directory and name, and the machine's name, in the
 * event's messages and stack frames. Errors from the CLI have them removed
 * before they reach the worker, but the SDK also captures the worker's own
 * uncaught errors, whose frames are absolute paths.
 */
function redactLocalDetailsInEvent(event: Sentry.ErrorEvent): void {
  if (event.message) event.message = redactLocalDetails(event.message)
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = redactLocalDetails(exception.value)
    for (const frame of exception.stacktrace?.frames ?? []) {
      if (frame.filename) frame.filename = redactLocalDetails(frame.filename)
      if (frame.abs_path) frame.abs_path = redactLocalDetails(frame.abs_path)
      if (frame.module) frame.module = redactLocalDetails(frame.module)
    }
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
        message: scrubErrorText(data.message),
        name: data.name,
        stack: scrubErrorText(data.stack),
        statusCode: data.statusCode,
      })
      telemetryDebug('Capturing exception in Sentry: %s', scrubErrorText(data.message))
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
