import {
  CREDENTIAL_PATTERNS, GDPR_FIELDS, isSensitiveName, PCI_FIELDS, PII_PATTERNS, Scrubber, type TextRule,
} from '@heroku/js-blanket'
import * as Sentry from '@sentry/node'

import {
  CLI_ROOT,
  CLIError,
  getDataDir,
  getVersion,
  isDev,
  isTelemetryEnabled,
  telemetryDebug,
} from './telemetry-config.js'
import {
  cliFramePath, describeError, type FrameRoots, frameRoots, LOCAL_DETAILS_RULE, LOCAL_PATHS_RULE, scrubErrorText,
} from './telemetry-scrubbing.js'
import {apiErrorId, errorStatusCode} from './worker-payload.js'

const SENTRY_DSN = 'https://76530569188e7ee2961373f37951d916@o4508609692368896.ingest.us.sentry.io/4508767754846208'

/**
 * Scrubber applied to every event before it leaves the process. Field names
 * catch structured values; patterns catch credentials and PII embedded in free
 * text (messages, stack frames, URLs). Credential patterns go first so a token
 * is replaced before the broader PII patterns see it, and the user's home
 * directory and name and the machine's name are replaced last, in every
 * string of the event. Errors from the CLI have those removed before they
 * reach the worker, but the SDK also captures the worker's own uncaught
 * errors. `localRule` replaces the local details; pass LOCAL_PATHS_RULE to
 * replace only paths.
 */
export function createSentryScrubber(localRule: TextRule = LOCAL_DETAILS_RULE): Scrubber {
  return new Scrubber({
    fields: [isSensitiveName, ...GDPR_FIELDS, ...PCI_FIELDS],
    patterns: [...CREDENTIAL_PATTERNS, ...PII_PATTERNS, localRule],
  })
}

/**
 * Event fields the CLI and the SDK set to fixed values, which Sentry groups
 * and filters issues by. They get credentials, personal data and paths
 * replaced, but not the machine's, domain's or user's name as a word: on a
 * machine named `production`, `environment: 'production'` would become
 * `<host>`.
 */
const FIXED_FIELDS = ['dist', 'environment', 'level', 'platform', 'release', 'sdk', 'tags'] as const

let fixedFieldScrubber: Scrubber | undefined

function scrubEvent(event: Sentry.ErrorEvent, scrubber: Scrubber): Sentry.ErrorEvent {
  fixedFieldScrubber ??= createSentryScrubber(LOCAL_PATHS_RULE)
  const rest: Partial<Sentry.ErrorEvent> = {...event}
  const fixed: Partial<Sentry.ErrorEvent> = {}
  for (const key of FIXED_FIELDS) {
    if (key in rest) {
      Object.assign(fixed, {[key]: rest[key]})
      delete rest[key]
    }
  }

  return {...scrubber.scrub(rest).data, ...fixedFieldScrubber.scrub(fixed).data} as Sentry.ErrorEvent
}

/** Where the frames {@link keepOnlyCliFrames} keeps are. */
export interface FrameDirectories {
  /** The CLI's install root. Defaults to this CLI's. */
  cliRoot?: string
  /** The CLI's data directory, where installed plugins are. Defaults to the one the worker was given. */
  dataDir?: string
}

/**
 * Build the Sentry init options. Exported so the scrubbing behavior can be
 * tested without starting the SDK.
 */
export function buildSentryOptions(scrubber: Scrubber = createSentryScrubber(), directories: FrameDirectories = {}): Sentry.NodeOptions {
  return {
    beforeSend(event, hint) {
      // The SDK fills server_name with the machine's hostname, which often
      // contains the user's name. It is not needed to triage CLI errors.
      // includeServerName stops the SDK reading it; this is a second layer.
      delete event.server_name
      keepOnlyCliFrames(event, frameRoots(directories.cliRoot ?? CLI_ROOT, directories.dataDir ?? getDataDir()))
      addErrorTags(event, hint.originalException)
      return scrubEvent(event, scrubber)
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

// A frame's source lines and local variables, which the SDK adds by reading
// the frame's file.
const SOURCE_FIELDS = ['pre_context', 'context_line', 'post_context', 'vars'] as const

/**
 * Keep only the paths of the CLI's own stack frames and of installed plugins.
 * A frame inside the CLI's install root gets its path relative to the root,
 * and a frame in a plugin the user installed its path from `node_modules/`
 * on, so a frame's path is the same on every machine and install method. An
 * installed plugin's source lines are removed: it can come from a private
 * registry. A frame anywhere else (a plugin the user linked or its
 * dependencies, a script that ran the CLI) becomes `<external>`, with its
 * module name and source lines removed: its path can name the user, and no
 * pattern has to recognize how. Node's own frames are left as they are.
 */
function keepOnlyCliFrames(event: Sentry.ErrorEvent, roots: FrameRoots): void {
  for (const exception of event.exception?.values ?? []) {
    for (const frame of exception.stacktrace?.frames ?? []) {
      const file = frame.abs_path ?? frame.filename
      if (!file) continue
      const location = cliFramePath(file, roots)
      if (location.kind === 'runtime') continue

      if (location.kind !== 'external') {
        frame.filename = location.path
        if (frame.abs_path) frame.abs_path = location.path
        // The SDK derives the module from the absolute path. For a Windows
        // path read on another platform, the module is that whole path.
        if (frame.module && /[/\\]/.test(frame.module)) delete frame.module
        frame.in_app = location.kind === 'cli' && !location.path.startsWith('node_modules/')
        if (location.kind === 'package') for (const key of SOURCE_FIELDS) delete frame[key]
        continue
      }

      frame.filename = '<external>'
      frame.in_app = false
      for (const key of ['abs_path', 'module', ...SOURCE_FIELDS] as const) delete frame[key]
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
