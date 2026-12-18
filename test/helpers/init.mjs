import * as chai from 'chai'
import chaiAsPromised from 'chai-as-promised'
import nock from 'nock'
import path from 'node:path'

process.env.TS_NODE_PROJECT = path.resolve('test/tsconfig.json')
// Env var used to prevent some expensive
// prerun and postrun hooks from initializing
process.env.IS_HEROKU_TEST_ENV = 'true'
// Clear the user's own telemetry opt-outs so tests don't depend on the
// developer's shell. IS_HEROKU_TEST_ENV above keeps telemetry off.
delete process.env.DISABLE_TELEMETRY
delete process.env.DO_NOT_TRACK
delete process.env.HEROKU_SKIP_ANALYTICS

process.env.HEROKU_SKIP_NEW_VERSION_CHECK = 'true'

// Once a test sets up the CLI's OpenTelemetry provider, it stays for the rest
// of the run, and spans that no test flushes (Sentry's HTTP spans, say) would
// go out on the batch timer during a later test. nock blocks that request, and
// OTel retries it for up to 10 seconds, timing the retries with Date.now(), so
// a test that fakes Date gets timers too long for Node and a
// TimeoutOverflowWarning in its stderr. Spans still go when send() flushes.
process.env.OTEL_BSP_SCHEDULE_DELAY = String((2 ** 31) - 1)

// Provide a fake API key so @heroku/sdk's token provider doesn't throw
// during tests (nock intercepts all HTTP calls regardless)
process.env.HEROKU_API_KEY = process.env.HEROKU_API_KEY || 'test-fake-token'

process.env.HEROKU_DATA_CONTROL_PLANE = 'test-control-plane'

// Force ANSI color support for tests while they run in non-tty
// TODO: We should consider turning this off for most tests and tests colors
// in a targeted way
process.env.FORCE_COLOR = '3'

// Set terminal size for tests to 200x50
process.env.COLUMNS = '200'
process.env.LINES = '50'
process.stdout.columns = 200
process.stdout.rows = 50
process.stderr.columns = 200
process.stderr.rows = 50
// On a TTY, Node resets columns/rows to the real terminal size on SIGWINCH, so
// resizing the window mid-run would undo the pinned size above and truncate tables.
for (const stream of [process.stdout, process.stderr]) {
  if (typeof stream._refreshSize === 'function') stream._refreshSize = () => {}
}

nock.disableNetConnect()
if (process.env.ENABLE_NET_CONNECT === 'true') {
  nock.enableNetConnect()
}

chai.use(chaiAsPromised)

// Disable truncation of assertion error messages
chai.config.truncateThreshold = 0
