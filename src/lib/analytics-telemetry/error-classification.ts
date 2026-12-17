import {isUnsupportedNodeCrash, UNSUPPORTED_NODE_ERROR_CODE} from '../check-node-version.js'
import {CLIError} from './telemetry-config.js'

// The code @heroku-cli/command gives the error it throws when a login prompt is
// needed but stdin is not a terminal. Copied rather than imported: importing
// it loads the whole package, which `heroku version` and help otherwise never
// load. A unit test checks it still matches the package's value.
export const NONINTERACTIVE_LOGIN_ERROR_CODE = 'HEROKU_NONINTERACTIVE_LOGIN'

// Actionable user-guidance messages the CI git helper rejects with
// (src/lib/ci/git.ts) — detached HEAD / not in a git repository.
const GIT_USER_ERROR_MESSAGES = [
  'Please checkout a branch before running this command',
  'Please run this command from the directory containing your project\'s git repo',
]

/**
 * Whether an error is an expected user/environment condition rather than a CLI
 * bug. Expected errors are recorded in Honeycomb but excluded from Sentry.
 */
export function isExpectedError(error: CLIError, nodeVersion: string = process.versions.node): boolean {
  // 4xx client errors (e.g. HerokuAPIError) — the user's request was rejected,
  // not a CLI bug. statusCode and http.statusCode are checked independently.
  if (is4xx(error.statusCode) || is4xx(error.http?.statusCode)) {
    return true
  }

  // Command not found (user typo): oclif exit code 127, or the not-found message.
  if (isCommandNotFound(error)) {
    return true
  }

  // The user interrupted with Ctrl+C.
  if (error.message === 'Received SIGINT') {
    return true
  }

  // An interactive login was required but stdin is not a TTY (piped input, CI,
  // or a 401 re-auth) — thrown by @heroku-cli/command.
  if (error.code === NONINTERACTIVE_LOGIN_ERROR_CODE) {
    return true
  }

  // Unsupported Node.js version. The telemetry `finally` hook sees the raw
  // SyntaxError before bin/run.js converts it, so match the underlying crash
  // as well as the converted error code.
  if (error.code === UNSUPPORTED_NODE_ERROR_CODE || isUnsupportedNodeCrash(nodeVersion, error)) {
    return true
  }

  // CI git helper guidance (detached HEAD / not in a git repo).
  if (GIT_USER_ERROR_MESSAGES.some(message => error.message.includes(message))) {
    return true
  }

  return false
}

function is4xx(statusCode?: number): boolean {
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
}

function isCommandNotFound(error: CLIError): boolean {
  // Both signals below come from @oclif/plugin-not-found's command_not_found
  // hook (it throws `this.error(..., {exit: 127})` with the message text), not
  // from oclif core — re-check them if that dependency (pinned ^3.x) changes
  // its exit code or wording.
  if (error.oclif?.exit === 127) {
    return true
  }

  // Message format: "Run <bin> help for a list of available commands."
  const {message} = error
  return message.includes('Run') && message.includes('help') && message.includes('for a list of available commands')
}
