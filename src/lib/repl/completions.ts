import {Command, Config} from '@oclif/core'
import {AsyncLocalStorage} from 'node:async_hooks'
import {stripVTControlCharacters} from 'node:util'

import {parseLine, scanArgs} from './argv.js'

type Flag = Command.Flag.Cached

/**
 * Map of commands used to provide completion
 * data. The key is the flag or arg name to
 * get data for and the value is the command
 * name, the arguments to pass to it, how to read the
 * value from a result if it isn't the name or id, and
 * how to find the results in the output if it isn't a
 * list of them.
 *
 * @example
 * heroku > pipelines:create --app <tab><tab>
 * heroku > spaces:create --team <tab><tab>
 */
const completionCommandByName = new Map<string, [string, string[], ((result: any) => string)?, ((output: any) => any[])?]>([
  ['addon', ['addons', ['--json'], undefined, output => output.addons]],
  ['app', ['apps', ['--all', '--json']]],
  ['domain', ['domains', ['--json'], domain => domain.hostname]],
  ['dyno', ['ps', ['--json']]],
  ['org', ['orgs', ['--json']]],
  ['pipeline', ['pipelines', ['--json']]],
  ['release', ['releases', ['--json'], release => `v${release.version}`]],
  ['space', ['spaces', ['--json']]],
  ['stack', ['apps:stacks', ['--json']]],
  ['team', ['teams', ['--json']]],
])

/**
 * How long a tab waits for a command that lists completion values. The command keeps running
 * after that, so a slow one still fills the cache for the next tab.
 */
const FETCH_TIMEOUT_MS = 3000

/** The output written by the command running in the current async context, if any. */
const captures = new AsyncLocalStorage<string[]>()
/** The number of commands running whose output is being captured. */
let capturing = 0
/** stdout's own write, while it is replaced to capture output. */
let originalWrite: typeof process.stdout.write | undefined

/**
 * Takes the place of stdout's write while commands run for completion. A write made by one of
 * them, in its async context, is captured for that command; any other write, such as the
 * REPL's own, goes to stdout.
 *
 * @param {...any} args the arguments to stdout's write
 * @returns {boolean} what stdout's write returns, or true for a captured write
 */
function captureWrite(...args: Parameters<typeof process.stdout.write>): boolean {
  const output = captures.getStore()
  if (!output) {
    return originalWrite!.apply(process.stdout, args)
  }

  const [chunk] = args
  output.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString())
  return true
}

/**
 * Runs a function and returns what it writes to stdout instead of printing it. Calls can overlap:
 * each gets only its own output, and stdout's write is put back when the last one finishes.
 *
 * @param {CallableFunction} fn the function to capture stdout for
 * @returns {Promise<string>} the output from stdout
 */
async function captureStdout(fn: () => Promise<void>): Promise<string> {
  const output: string[] = []
  if (capturing++ === 0) {
    originalWrite = process.stdout.write
    process.stdout.write = captureWrite as typeof process.stdout.write
  }

  try {
    await captures.run(output, fn)
    return output.join('')
  } finally {
    if (--capturing === 0) {
      process.stdout.write = originalWrite!
      originalWrite = undefined
    }
  }
}

/** The names whose values belong to an app, so they are listed for the app being used. */
const appScopedNames = new Set(['addon', 'domain', 'dyno', 'release'])

/** Commands whose arg names something new, so the existing ones aren't offered for it. */
const createCommands = new Set(['apps:create', 'create', 'enterprise:teams:create', 'orgs:create', 'spaces:create'])

/**
 * The flags that can still be given, as `--name` and then `-c`: flags not given yet and
 * `multiple` flags. Required flags come first, then flags that take a value, then booleans.
 *
 * @param {Record<string, Flag>} flags the command's flags
 * @param {string[]} given the names of the flags already given
 * @returns {string[]} the flags, as they would be typed
 */
function flagNames(flags: Record<string, Flag>, given: string[]): string[] {
  const rank = ({required, type}: Flag) => (required ? 0 : (type === 'option' ? 1 : 2))
  const available = Object.values(flags)
    .filter(flag => (flag.type === 'option' && flag.multiple) || !given.includes(flag.name))
    .sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : 1))
  return [
    ...available.map(({name}) => `--${name}`),
    ...available.filter(({char}) => char).map(({char}) => `-${char}`),
  ]
}

/**
 * Tab completion for the REPL: command names, `set` names and values, and
 * the flags, flag values and args of a command, from the oclif manifest and
 * from the Heroku API.
 */
export class ReplCompleter {
  /**
   * Completion data by flag or arg name, and app for names that belong to one, fetched from the
   * Heroku API. A fetch still running is shared, so the command runs once however many tabs
   * wait for it. A fetch that fails is dropped, so the next tab tries again.
   *
   * No attempt is made to invalidate this cache
   * but it is not preserved between sessions.
   */
  private completionResultsByName = new Map<string, Promise<any[]>>()

  /**
   * @param {Config} config The oclif core config object
   * @param {ReadonlyMap<string, string>} setValues the values given with `set`, such as the app
   * @param {number} timeout how long a tab waits, in milliseconds, for a command that lists values
   */
  constructor(
    private readonly config: Config,
    private readonly setValues: ReadonlyMap<string, string> = new Map(),
    private readonly timeout = FETCH_TIMEOUT_MS,
  ) {}

  /**
   * Completes a line, for readline's completer.
   *
   * Readline takes the matches' common prefix and puts it in place of the returned text before
   * the cursor. So that text is the word being typed, or '' after a space, and every match starts
   * with it. Anything else changes the line: `--app <tab>` became `-myapp`, and `set <tab>`
   * crashed the REPL.
   *
   * @param {string} line the line typed so far
   * @returns {Promise<[string[], string]>} the matches, and the word being typed
   */
  async complete(line: string): Promise<[string[], string]> {
    try {
      const words = parseLine(line)
      // The line is split as it would be run. Trailing whitespace is dropped, so check for it: it
      // means the next word hasn't started.
      const current = /\s$/.test(line) ? '' : words.pop() ?? ''
      const candidates = await this.candidates(words, current)
      return [candidates.filter(candidate => candidate.startsWith(current)), current]
    } catch {
      // The line has shell syntax the REPL refuses to run, or is malformed. Offer nothing.
      return [[], '']
    }
  }

  /**
   * What could be typed in place of the current word, before it is matched against what has been
   * typed of it.
   *
   * @param {string[]} words the words before the current one
   * @param {string} current the word being typed, or '' after a space
   * @returns {Promise<string[]>} the candidates
   */
  private async candidates(words: string[], current: string): Promise<string[]> {
    const [command, ...given] = words
    if (command === undefined) {
      return this.config.commands.map(({id}) => id).sort()
    }

    if (command === 'set') {
      if (given.length === 0) {
        return [...completionCommandByName.keys()]
      }

      return given.length === 1 ? this.valuesFor(given[0], this.setValues.get('app')) : []
    }

    const commandMeta = this.config.findCommand(command)
    if (!commandMeta) {
      return []
    }

    const {flags} = commandMeta
    const scanned = scanArgs(given, flags)
    const app = scanned.values.app ?? this.setValues.get('app')
    // After `--` every word is an arg.
    const remainingFlags = scanned.end < given.length ? [] : flagNames(flags, scanned.flags)
    if (current.startsWith('-') && remainingFlags.length > 0) {
      const equals = current.indexOf('=')
      if (!current.startsWith('--') || equals === -1) {
        return remainingFlags
      }

      // `--app=my<tab>` completes the value.
      const {pending} = scanArgs([current.slice(0, equals)], flags)
      return pending ? (await this.flagValues(flags[pending], app)).map(value => current.slice(0, equals + 1) + value) : []
    }

    if (scanned.pending) {
      return this.flagValues(flags[scanned.pending], app)
    }

    const arg = Object.values(commandMeta.args ?? {})[scanned.args.length]
    return arg && !createCommands.has(commandMeta.id) ? this.valuesFor(arg.name, app) : []
  }

  /**
   * The values a flag can take: its options, or the names from the Heroku API.
   *
   * @param {Flag} flag the flag
   * @param {string} [app] the app the command is for, if known
   * @returns {Promise<string[]>} the values
   */
  private async flagValues(flag: Flag, app?: string): Promise<string[]> {
    if (flag.type === 'option' && flag.options?.length) {
      return [...flag.options]
    }

    return this.valuesFor(flag.name, app)
  }

  /**
   * The names from the Heroku API for a flag or arg name such as `app`, fetched once. Names that
   * belong to an app, such as dynos, are fetched for each app.
   *
   * @param {string} name the flag or arg name
   * @param {string} [app] the app the command is for, if known. Without it, the command that lists
   * the names finds the app itself, as it would when run.
   * @returns {Promise<string[]>} the names, sorted, or none if the name has no command to list them
   * or it doesn't finish within the timeout
   */
  private async valuesFor(name: string, app?: string): Promise<string[]> {
    const completionCommand = completionCommandByName.get(name)
    if (!completionCommand) {
      return []
    }

    const forApp = appScopedNames.has(name) ? app : undefined
    const key = forApp === undefined ? name : `${name} --app ${forApp}`
    let fetching = this.completionResultsByName.get(key)
    if (!fetching) {
      const [command, args, , resultsIn] = completionCommand
      const argv = forApp === undefined ? args : [...args, '--app', forApp]
      fetching = captureStdout(() => this.config.runCommand(command, argv))
        .then(output => {
          const parsed = JSON.parse(stripVTControlCharacters(output) || '[]')
          return (resultsIn && !Array.isArray(parsed) ? resultsIn(parsed) : parsed) ?? []
        })
      this.completionResultsByName.set(key, fetching)
      fetching.catch(() => {
        if (this.completionResultsByName.get(key) === fetching) {
          this.completionResultsByName.delete(key)
        }
      })
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), this.timeout)
    })
    const results = await Promise.race([fetching, timedOut]).finally(() => clearTimeout(timer))
    if (!results) {
      return []
    }

    const value = completionCommand[2] ?? ((result: any) => result.name ?? result.id)
    return results.map(result => value(result)).sort()
  }
}
