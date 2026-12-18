/* eslint-disable n/no-process-exit */
import {hux} from '@heroku/heroku-cli-util'
import {Config, run, ux} from '@oclif/core'
// do not use the older node:readline module
// else things will break
import * as readline from 'node:readline/promises'

import {parseLine, scanArgs} from './repl/argv.js'
import {ReplCompleter} from './repl/completions.js'
import {maxHistory, ReplStorage} from './repl/storage.js'

export class HerokuRepl {
  /**
   * Tab completion for the readline interface
   */
  private completer: ReplCompleter
  /**
   * The OClif config object containing
   * the command metadata and the means
   * to execute commands
   */
  private config: Config
  /**
   * Whether the REPL is driven by the Heroku MCP server, which reads results between markers
   */
  private readonly mcpMode = process.env.HEROKU_MCP_MODE === 'true'
  /**
   * Processes the line received from the terminal stdin
   *
   * @param {string} input the line to process
   * @returns {Promise<void>} a promise that resolves when the command has been executed
   */
  private processLine = async (input: string): Promise<void> => {
    if (input.trim() === '') {
      this.rl.prompt()
      return
    }

    this.storage.appendHistory(input)

    let words: string[]
    try {
      words = parseLine(input)
    } catch (error: unknown) {
      this.refuseLine(error instanceof Error ? error.message : String(error))
      return
    }

    const [command = '', ...args] = words

    if (command === 'exit') {
      // process.exit skips readline's close event, which saves the set values.
      this.saveSetValues()
      await this.storage.endHistory()
      // eslint-disable-next-line unicorn/no-process-exit
      process.exit(0)
    }

    if (command === 'history') {
      // Oldest first, as a shell prints it. The storage keeps the newest first, as readline does.
      process.stdout.write([...this.storage.history].reverse().join('\n') + '\n')
      this.rl.prompt()
      return
    }

    if (command === 'set' || command === 'unset') {
      this.updateFlagsByName(command, args)
      this.rl.prompt()
      return
    }

    const cmd = this.config.findCommand(command)

    if (!cmd) {
      const hint = command.startsWith('-') ? ' The command name must come first, for example: apps:info --app myapp' : ''
      this.refuseLine(`"${command}" is not a valid command.${hint}`)
      return
    }

    try {
      // Values from `set` go after the user's flags and before any `--`. After `--` they would be
      // positionals, and before the user's positionals a `multiple` flag would take them as values.
      // A value is skipped when the user passed the flag, which oclif would reject as a duplicate.
      const scanned = scanArgs(args, cmd.flags)
      const setArgs = [...this.setValues]
        .filter(([key]) => Object.hasOwn(cmd.flags, key) && !scanned.flags.includes(key))
        .flatMap(([key, value]) => [`--${key}`, value])
      const argv = [command, ...args.slice(0, scanned.end), ...setArgs, ...args.slice(scanned.end)]

      // Any commands that prompt the user will cause
      // the REPL to enter an invalid state. We need
      // to pause the readline interface and restore
      // it when the command is done.
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(false)
      }

      this.rl.close()
      this.rl.off('line', this.processLine)
      if (this.mcpMode) {
        process.stdout.write('<<<BEGIN RESULTS>>>\n')
      }

      process.argv.length = 2
      process.argv.push(...argv)
      await this.runArgv(argv)
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      if (this.mcpMode) {
        process.stderr.write(`<<<ERROR>>>\n${errorMessage}\n<<<END ERROR>>>\n`)
      } else {
        console.error(errorMessage)
      }
    } finally {
      if (process.stdin.isTTY) {
        process.stdin.setRawMode(true)
      }

      if (this.mcpMode) {
        process.stdout.write('<<<END RESULTS>>>\n')
      }

      this.createInterface()
      this.start()
      // Force readline to refresh the current line
      this.rl.write('', {ctrl: true, name: 'u'})
    }
  }
  /**
   * The readline interface used for the REPL
   */
  private rl!: readline.Interface
  /**
   * A map of key/value pairs used for
   * the 'set' and 'unset' command
   */
  private setValues = new Map<string, string>()
  /**
   * The history and state files
   */
  private storage: ReplStorage

  /**
   * Constructs a new instance of the HerokuRepl class.
   *
   * @param {Config} config The oclif core config object
   */
  constructor(config: Config) {
    this.completer = new ReplCompleter(config, this.setValues)
    this.storage = new ReplStorage(config.dataDir)
    // The files are read once. The readline interface is recreated after every command.
    this.storage.loadHistory()
    // Values saved by `set` in an interactive session would otherwise be added to every MCP tool
    // call that leaves the flag out, for example running it against an app the user set earlier.
    if (!this.mcpMode) {
      this.loadState()
    }

    this.createInterface()
    this.config = config
  }

  /**
   * Closes the REPL by closing the readline interface and history stream.
   *
   * @returns {void}
   */
  close() {
    this.rl.close()
    this.storage.closeHistory()
  }

  /**
   * Runs a command line through oclif. A method so tests can see the argv it receives.
   *
   * @param {string[]} argv the command name followed by its arguments
   * @returns {Promise<void>} a promise that resolves when the command has finished
   */
  protected async runArgv(argv: string[]): Promise<void> {
    await run(argv, this.config)
  }

  /**
   * Starts the REPL by showing the prompt.
   *
   * @returns {void}
   */
  start() {
    this.rl.prompt()
  }

  /**
   * Creates a new readline interface.
   *
   * @returns {readline.Interface} the readline interface
   */
  private createInterface() {
    this.rl = readline.createInterface({
      // The MCP server sends whole lines, so there is nothing to complete.
      ...(this.mcpMode ? {} : {completer: (line: string) => this.completer.complete(line)}),
      historySize: maxHistory,
      input: process.stdin,
      output: process.stdout,
      prompt: this.setValues.has('app') ? `${this.setValues.get('app')} > ` : 'heroku > ',
      removeHistoryDuplicates: true,
    })
    this.storage.openHistory()

    // @ts-expect-error history exists at runtime but not in types
    this.rl.history.push(...this.storage.history)
    this.rl.on('line', this.processLine)
    this.rl.once('close', () => {
      this.storage.closeHistory()
      this.saveSetValues()
    })
    this.rl.prompt()
  }

  /**
   * Loads the values saved by `set` in a previous session.
   * @returns {void}
   */
  private loadState() {
    const state = this.storage.readSetValues()
    if (state) {
      for (const [key, value] of Object.entries(state)) {
        if (key && value) {
          this.setValues.set(key, String(value))
        }
      }

      process.stdout.write('session restored\n')
    }
  }

  /**
   * Reports a line that can't be run and shows the prompt again. In MCP mode the error goes
   * between the result markers, because the MCP server waits for the end marker.
   *
   * @param {string} message the reason the line wasn't run
   * @returns {void}
   */
  private refuseLine(message: string): void {
    if (this.mcpMode) {
      process.stdout.write('<<<BEGIN RESULTS>>>\n')
      process.stderr.write(`<<<ERROR>>>\n${message}\n<<<END ERROR>>>\n`)
      process.stdout.write('<<<END RESULTS>>>\n')
    } else {
      console.error(message)
    }

    this.rl.prompt()
  }

  /**
   * Saves the values set by `set` for the next session, except in MCP mode, which doesn't use them.
   *
   * @returns {void}
   */
  private saveSetValues(): void {
    if (!this.mcpMode) {
      this.storage.writeSetValues(this.setValues)
    }
  }

  /**
   * Updates the session state based on the command and args.
   *
   * @param {'set'|'unset'} command either 'set' or 'unset'
   * @param {string[]} args an array of arg names
   * @returns {void}
   */
  private updateFlagsByName(command: 'set' | 'unset', args: string[]): void {
    if (command === 'set') {
      const [key, value] = args
      if (key && value) {
        this.setValues.set(key, value)
        process.stdout.write(`setting --${key} to ${value}\n`)

        if (key === 'app') {
          this.rl.setPrompt(`${value} > `)
        }
      } else {
        const values = []
        for (const [flag, value] of this.setValues) {
          values.push({flag, value})
        }

        if (values.length === 0) {
          return console.info('no flags set')
        }

        ux.stdout(hux.table(values, {
          flag: {header: 'Flag'},
          value: {header: 'Value'},
        }))
      }
    }

    if (command === 'unset') {
      const [key] = args
      process.stdout.write(`unsetting --${key}\n`)

      this.setValues.delete(key)
      if (key === 'app') {
        this.rl.setPrompt('heroku > ')
      }
    }
  }
}
