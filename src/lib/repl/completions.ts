import {Command, Config} from '@oclif/core'
import {stripVTControlCharacters} from 'node:util'
import * as shellQuote from 'shell-quote'

import {scanArgs} from './argv.js'

type Flag = Command.Flag.Cached

/**
 * Map of commands used to provide completion
 * data. The key is the flag or arg name to
 * get data for and the value is the command
 * name and the arguments to pass to it.
 *
 * @example
 * heroku > pipelines:create --app <tab><tab>
 * heroku > spaces:create --team <tab><tab>
 */
const completionCommandByName = new Map<string, [string, string[]]>([
  ['addon', ['addons', ['--json']]],
  ['app', ['apps', ['--all', '--json']]],
  ['domain', ['domains', ['--json']]],
  ['dyno', ['ps', ['--json']]],
  ['org', ['orgs', ['--json']]],
  ['pipeline', ['pipelines', ['--json']]],
  ['release', ['releases', ['--json']]],
  ['space', ['spaces', ['--json']]],
  ['stack', ['apps:stacks', ['--json']]],
  ['team', ['teams', ['--json']]],
])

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
   * Completion data by flag or arg name, fetched from the Heroku API.
   *
   * No attempt is made to invalidate this cache
   * but it is not preserved between sessions.
   */
  private completionResultsByName = new Map<string, any[]>()

  /**
   * @param {Config} config The oclif core config object
   */
  constructor(private readonly config: Config) {}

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
      const words = shellQuote.parse(line).filter((token): token is string => typeof token === 'string')
      // shell-quote drops trailing whitespace, which means the next word hasn't started.
      const current = /\s$/.test(line) ? '' : words.pop() ?? ''
      const candidates = await this.candidates(words, current)
      return [candidates.filter(candidate => candidate.startsWith(current)), current]
    } catch {
      // A half-typed line can be malformed, such as an unclosed `${`. Offer nothing.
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

      return given.length === 1 ? this.valuesFor(given[0]) : []
    }

    const commandMeta = this.config.findCommand(command)
    if (!commandMeta) {
      return []
    }

    const {flags} = commandMeta
    const scanned = scanArgs(given, flags)
    // After `--` every word is an arg.
    const remainingFlags = scanned.end < given.length ? [] : flagNames(flags, scanned.flags)
    if (current.startsWith('-') && remainingFlags.length > 0) {
      const equals = current.indexOf('=')
      if (!current.startsWith('--') || equals === -1) {
        return remainingFlags
      }

      // `--app=my<tab>` completes the value.
      const {pending} = scanArgs([current.slice(0, equals)], flags)
      return pending ? (await this.flagValues(flags[pending])).map(value => current.slice(0, equals + 1) + value) : []
    }

    if (scanned.pending) {
      return this.flagValues(flags[scanned.pending])
    }

    const arg = Object.values(commandMeta.args ?? {})[scanned.args.length]
    const argValues = arg ? (await this.valuesFor(arg.name)).filter(value => value.startsWith(current)) : []
    if (argValues.length > 0) {
      return argValues
    }

    // Nothing to complete here, so show that flags can follow.
    if (remainingFlags.length > 0) {
      return [current ? `${current} --` : '--']
    }

    return []
  }

  /**
   * Capture stdout by deflecting it to a
   * trap function and returning the output.
   *
   * This is useful for silently capturing the output
   * of a command that normally prints to stdout.
   *
   * @param {CallableFunction} fn the function to capture stdout for
   * @returns {Promise<string>} the output from stdout
   */
  private async captureStdout(fn: () => Promise<void>): Promise<string> {
    const output: string[] = []
    const originalWrite = process.stdout.write
    // Replace stdout.write temporarily
    process.stdout.write = chunk => {
      output.push(typeof chunk === 'string' ? chunk : chunk.toString())
      return true
    }

    try {
      await fn()
      return output.join('')
    } finally {
      // Restore original stdout
      process.stdout.write = originalWrite
    }
  }

  /**
   * The values a flag can take: its options, or the names from the Heroku API.
   *
   * @param {Flag} flag the flag
   * @returns {Promise<string[]>} the values
   */
  private async flagValues(flag: Flag): Promise<string[]> {
    if (flag.type === 'option' && flag.options?.length) {
      return [...flag.options]
    }

    return this.valuesFor(flag.name)
  }

  /**
   * The names from the Heroku API for a flag or arg name such as `app`, fetched once.
   *
   * @param {string} name the flag or arg name
   * @returns {Promise<string[]>} the names, sorted, or none if the name has no command to list them
   */
  private async valuesFor(name: string): Promise<string[]> {
    const completionCommand = completionCommandByName.get(name)
    if (!completionCommand) {
      return []
    }

    let results = this.completionResultsByName.get(name) ?? []
    if (results.length === 0) {
      const [command, args] = completionCommand
      const output = await this.captureStdout(() => this.config.runCommand(command, args))
      results = JSON.parse(stripVTControlCharacters(output) || '[]')
      this.completionResultsByName.set(name, results)
    }

    return results.map((result: any) => result.name ?? result.id).sort()
  }
}
