import {Config} from '@oclif/core'
import {stripVTControlCharacters} from 'node:util'
import * as shellQuote from 'shell-quote'

import {scanArgs} from './argv.js'

type Input = {long: string; short: string}
type Completions = [string[], string]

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
   * @param {string} line the line typed so far
   * @returns {Promise<[string[], string]>} the completions and the input they replace
   */
  async complete(line: string): Promise<Completions> {
    try {
      // Use shell-quote to tokenize the line for robust parsing
      const tokens = shellQuote.parse(line)
      const stringTokens = tokens.filter((t): t is string => typeof t === 'string')
      const [command = '', ...parts] = stringTokens
      if (command === 'set') {
        return await this.buildSetCompletions(parts)
      }

      const commandMeta = this.config.findCommand(command)
      if (!commandMeta) {
        const matches = this.config.commands.filter(({id}: any) => id.startsWith(command))
        return [matches.map(({id}: any) => id).sort(), line]
      }

      return await this.buildCompletions(commandMeta, parts, line)
    } catch {
      // A half-typed line can be malformed, such as an unclosed `${`. Offer nothing.
      return [[], line]
    }
  }

  /**
   * Build completions for a command.
   * The completions are based on the
   * metadata for the command and the
   * user input.
   *
   * @param {Record<string, unknown>} commandMeta the metadata for the command
   * @param {string[]} flagsOrArgs the flags or args for the command
   * @param {string} line the current line
   * @returns {Promise<[string[], string]>} the completions and the current input
   */
  private async buildCompletions(commandMeta: any, flagsOrArgs: string[] = [], line = ''): Promise<Completions> {
    const {args, flags} = commandMeta
    const {optionalInputs: optionalFlags, requiredInputs: requiredFlags} = this.collectInputsFromManifest(flags)
    const {optionalInputs: optionalArgs, requiredInputs: requiredArgs} = this.collectInputsFromManifest(args)

    const {args: userArgs, flags: userFlags} = scanArgs(flagsOrArgs, flags)
    // eslint-disable-next-line unicorn/prefer-at
    const current = flagsOrArgs[flagsOrArgs.length - 1] ?? ''
    // A word still being typed is the arg to complete, not one already given.
    // eslint-disable-next-line unicorn/prefer-at
    const typing = current !== '' && !/\s$/.test(line) && userArgs[userArgs.length - 1] === current
    const givenArgs = typing ? userArgs.slice(0, -1) : userArgs

    // Order of precedence:
    // 1. Required flags
    // 2. Required args
    // 3. Optional flags
    // 4. Optional args
    // 5. End of line
    // Flags *must* occur first since they may influence
    // the completions for args.
    return await this.getCompletionsForFlag(line, current, requiredFlags, userFlags, commandMeta)
      || await this.getCompletionsForArg(current, requiredArgs, givenArgs, typing)
      || await this.getCompletionsForFlag(line, current, optionalFlags, userFlags, commandMeta)
      || await this.getCompletionsForArg(current, optionalArgs, givenArgs, typing)
      || this.getCompletionsForEndOfLine(line, flags, userFlags)
  }

  /**
   * Get completions for the `set` command: a name,
   * or the values for a name.
   *
   * @param {[string, string]} parts the parts for a line to get completions for
   * @returns {[string[], string]} the completions and the current input
   */
  private async buildSetCompletions(parts: string[]): Promise<Completions> {
    const [name, current] = parts
    if (parts.length > 0 && completionCommandByName.has(name)) {
      return [await this.getCompletion(name, current), current]
    }

    // Critical to completions operating as expected;
    // the completions must be filtered to omit keys
    // that do not match our name (if a name exists).
    const completions = [...completionCommandByName.keys()]
      .filter(c => !name || c.startsWith(name))

    return [completions, name ?? current]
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
   * Collect inputs from the command manifest and sorts
   * them by type and then by required status.
   *
   * @param {Record<string, unknown>} commandMeta the metadata from the command manifest
   * @returns {{requiredInputs: {long: string, short: string}[], optionalInputs: {long: string, short: string}[]}} the inputs from the command manifest
   */
  private collectInputsFromManifest(commandMeta: any): {optionalInputs: Input[]; requiredInputs: Input[]} {
    const requiredInputs: Input[] = []
    const optionalInputs: Input[] = []

    // Prioritize options over booleans
    const keysByType = Object.keys(commandMeta).sort((a, b) => {
      const {type: aType} = commandMeta[a]
      const {type: bType} = commandMeta[b]
      if (aType === bType) {
        return 0
      }

      if (aType === 'option') {
        return -1
      }

      if (bType === 'option') {
        return 1
      }

      return 0
    })
    const includedFlags = new Set()
    for (const key of keysByType) {
      const {char: short, name: long, required: isRequired} = commandMeta[key]
      if (includedFlags.has(long)) {
        continue
      }

      includedFlags.add(long)
      if (isRequired) {
        requiredInputs.push({long, short})
        continue
      }

      optionalInputs.push({long, short})
    }

    // Prioritize required inputs
    // over optional inputs
    // required inputs are sorted
    // alphabetically. optional
    // inputs are sorted alphabetically
    // and then pushed to the end of
    // the list.
    requiredInputs.sort((a, b) => {
      if (a.long < b.long) {
        return -1
      }

      if (a.long > b.long) {
        return 1
      }

      return 0
    })

    return {optionalInputs, requiredInputs}
  }

  /**
   * Get completions for a flag.
   *
   * @param {string} flag the flag to get the completion for
   * @param {string} startsWith the string to match against
   * @returns {Promise<[string[]]>} the completions
   */
  private async getCompletion(flag: string, startsWith: string): Promise<string[]> {
    // attempt to retrieve the options from the
    // Heroku API. If the options have already
    // been retrieved, they will be cached.
    const completionCommand = completionCommandByName.get(flag)
    if (!completionCommand) {
      return []
    }

    let result = this.completionResultsByName.get(flag) ?? []
    if (result.length === 0) {
      const [command, args] = completionCommand
      const completionsStr = await this.captureStdout(() => this.config.runCommand(command, args)) ?? '[]'
      result = JSON.parse(stripVTControlCharacters(completionsStr))
      this.completionResultsByName.set(flag, result)
    }

    return result
      .map((obj: any) => obj.name ?? obj.id)
      .filter((name: string) => !startsWith || name.startsWith(startsWith))
      .sort()
  }

  /**
   * Get completions for an arg.
   *
   * @param {string} current the current input
   * @param {({long: string}[])} args the args for the command
   * @param {string[]} userArgs the args that have already been used
   * @param {boolean} typing whether current is a half-typed value for the arg, which a placeholder must not replace
   * @returns {Promise<[string[], string] | null>} the completions and the current input
   */
  private async getCompletionsForArg(current: string, args: Array<{long: string}> = [], userArgs: string[] = [], typing = false): Promise<Completions | null> {
    if (userArgs.length <= args.length) {
      const arg = args[userArgs.length]
      if (arg) {
        const {long} = arg
        if (completionCommandByName.has(long)) {
          const completions = await this.getCompletion(long, current)
          if (completions.length > 0) {
            return [completions, current]
          }
        }

        return typing ? null : [[`<${long}>`], current]
      }
    }

    return null
  }

  /**
   * Get completions for the end of the line.
   *
   * @param {string} line the current line
   * @param {Record<string, unknown>} flags the flags for the command
   * @param {string[]} userFlags the names of the flags that have already been used
   * @returns {[string[], string]} the completions and the current input
   */
  private getCompletionsForEndOfLine(line: string, flags: any, userFlags: string[]): Completions {
    // If there are no more flags to complete,
    // return an empty array.
    return new Set(userFlags).size < Object.keys(flags).length ? [[line.endsWith(' ') ? '--' : ' --'], ''] : [[], '']
  }

  /**
   * Get completions for a flag or flag value.
   *
   * @param {string} line the current line
   * @param {string} current the current input
   * @param {string[]} flags the flags for the command
   * @param {string[]} userFlags the names of the flags that have already been used, in order
   * @param {Record<string, unknown>} commandMeta the metadata for the command
   * @returns {Promise<[string[], string]>} the completions and the current input
   */
  private async getCompletionsForFlag(line: string, current: string, flags: any, userFlags: string[], commandMeta: any): Promise<Completions | null> {
    // flag completion for long and short flags.
    // flags that have already been used are
    // not included in the completions.
    const isFlag = current.startsWith('-')
    const isLongFlag = current.startsWith('--')
    if (isFlag) {
      const rawFlag = isLongFlag ? current.slice(2) : current.slice(1)
      const prop = isLongFlag ? 'long' : 'short'
      const matched = flags
        .filter((flag: any) => !userFlags.includes(flag.long)
          && (!rawFlag || flag[prop]?.startsWith(rawFlag)))
        .map((f: any) => isLongFlag ? f.long : f.short)
        .filter(Boolean)

      if (matched?.length > 0) {
        return [matched, rawFlag]
      }
    }

    // Does the flag have a value or is it
    // expected to have a value?
    // eslint-disable-next-line unicorn/prefer-at
    const flag = userFlags[userFlags.length - 1]
    // Names are the command's own flag keys, or a flag it doesn't define, so look up own keys only.
    const flagMeta = flag !== undefined && Object.hasOwn(commandMeta.flags, flag) ? commandMeta.flags[flag] : undefined
    const isBooleanFlag = flagMeta?.type === 'boolean'
    if (this.isFlagValueComplete(line) || isBooleanFlag || current === '--' || current === '-') {
      return null
    }

    const {name, options, type} = flagMeta ?? {}
    // Options are defined in the metadata
    // for the command. If the flag has options
    // defined, we will attempt to complete
    // based on the options.
    if (type === 'option') {
      if (options?.length > 0) {
        const optionComplete = options.includes(current)
        const matched = options.filter((o: string) => o.startsWith(current))

        if (!optionComplete) {
          return matched.length > 0 ? [matched, current] : [options, current]
        }
      }

      return [await this.getCompletion(name, isFlag ? '' : current), current]
    }

    return null
  }

  private isFlagValueComplete(input: string): boolean {
    const tokens = shellQuote.parse(input.trim())
    const len = tokens.length
    if (len === 0) {
      return false
    }

    const lastToken = tokens[len - 1]

    // "-" or "--" means the flag name is absent
    if (lastToken === '-' || lastToken === '--') {
      return false
    }

    // back up to the last flag and store the index
    let lastFlagIndex = -1
    for (let i = len - 1; i >= 0; i--) {
      const token = tokens[i]
      if (typeof token === 'string' && token.startsWith('-')) {
        lastFlagIndex = i
        break
      }
    }

    // No flag, nothing to complete
    if (lastFlagIndex === -1) {
      return true
    }

    // If the last flag is the last token
    // e.g., "run hello.sh --app"
    if (lastFlagIndex === len - 1) {
      return false
    }

    // If the last flag has a value
    if (lastFlagIndex === len - 2) {
      // e.g., "run hello.sh --app heroku-vscode "
      // If input ends with whitespace assume the value is complete
      return /\s$/.test(input)
    }

    // If the last flag is followed by more than one value, treat as complete
    // since the last value is likely to be an argument
    return true
  }
}
