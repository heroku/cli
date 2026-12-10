import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = process.env.HOME || process.env.USERPROFILE || os.homedir()
export const maxHistory = 1000

/**
 * Reads and writes the REPL's files in the CLI's data directory: the command history, and the
 * values saved by `set` between sessions. They used to be in the home directory, so they are read
 * from there until the REPL has saved them in the data directory.
 */
export class ReplStorage {
  /**
   * The history of the REPL commands used, most recent first, as readline keeps it
   */
  history: string[] = []
  /** Where the files are kept. */
  readonly historyFile: string
  readonly stateFile: string
  /**
   * The write stream for the history file
   */
  private historyStream: fs.WriteStream | undefined
  /** Where the files were kept before they moved to the data directory. */
  private readonly legacyHistoryFile: string
  private readonly legacyStateFile: string

  /**
   * @param {string} dataDir the CLI's data directory, oclif's `config.dataDir`
   * @param {string} legacyDir the directory the files used to be in
   */
  constructor(dataDir: string, legacyDir = home) {
    this.historyFile = path.join(dataDir, 'repl_history')
    this.stateFile = path.join(dataDir, 'repl_state.json')
    this.legacyHistoryFile = path.join(legacyDir, '.heroku_repl_history')
    this.legacyStateFile = path.join(legacyDir, '.heroku_repl_state')
  }

  /**
   * Adds a line to the history and the history file.
   *
   * @param {string} line the line typed at the prompt
   * @returns {void}
   */
  appendHistory(line: string): void {
    this.history.unshift(line)
    this.history.length = Math.min(this.history.length, maxHistory)
    this.historyStream?.write(line + '\n')
  }

  /**
   * Closes the history file.
   *
   * @returns {void}
   */
  closeHistory(): void {
    this.historyStream?.close()
  }

  /**
   * Closes the history file once its pending lines are written, so
   * that none are lost when the process exits right after.
   *
   * @returns {Promise<void>} a promise that resolves when the file is written
   */
  async endHistory(): Promise<void> {
    const stream = this.historyStream
    if (stream) {
      await new Promise<void>(resolve => {
        stream.end(() => resolve())
      })
    }
  }

  /**
   * Wrapper methods for file system operations to enable testing
   */
  protected fsCreateWriteStream(file: string, options: any): fs.WriteStream {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    return fs.createWriteStream(file, options)
  }

  protected fsExistsSync(path: string): boolean {
    return fs.existsSync(path)
  }

  // eslint-disable-next-line no-undef
  protected fsReadFileSync(path: string, encoding: BufferEncoding): string {
    return fs.readFileSync(path, encoding)
  }

  protected fsWriteFileSync(file: string, data: string): void {
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, data, 'utf8')
  }

  /**
   * Loads the history from the history file.
   *
   * @returns {void}
   */
  loadHistory(): void {
    let content: string | undefined
    if (this.fsExistsSync(this.historyFile)) {
      content = this.fsReadFileSync(this.historyFile, 'utf8')
    } else if (this.fsExistsSync(this.legacyHistoryFile)) {
      // New lines are appended to the new file, so copy the old history into it once.
      content = this.fsReadFileSync(this.legacyHistoryFile, 'utf8')
      this.fsWriteFileSync(this.historyFile, content)
    }

    if (content !== undefined) {
      const lines = content
        .split('\n')
        .filter(line => line.trim())
        .reverse()
      this.history = lines.slice(0, maxHistory)
    }
  }

  /**
   * Opens a write stream for new history entries.
   *
   * @returns {void}
   */
  openHistory(): void {
    this.historyStream = this.fsCreateWriteStream(this.historyFile, {
      encoding: 'utf8',
      flags: 'a',
    })
  }

  /**
   * Reads the values saved by `set` in a previous session.
   *
   * @returns {Record<string, unknown> | undefined} the saved values, or undefined if there is no readable state file
   */
  readSetValues(): Record<string, unknown> | undefined {
    const file = [this.stateFile, this.legacyStateFile].find(candidate => this.fsExistsSync(candidate))
    if (file === undefined) {
      return undefined
    }

    try {
      const state = JSON.parse(this.fsReadFileSync(file, 'utf8'))
      return state !== null && typeof state === 'object' ? state : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Saves the values set by `set` for the next session.
   *
   * @param {Map<string, string>} values the values to save
   * @returns {void}
   */
  writeSetValues(values: Map<string, string>): void {
    this.fsWriteFileSync(this.stateFile, JSON.stringify(Object.fromEntries(values)))
  }
}
