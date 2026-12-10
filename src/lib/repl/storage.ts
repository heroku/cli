import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = process.env.HOME || process.env.USERPROFILE || os.homedir()
export const historyFile = path.join(home, '.heroku_repl_history')
export const stateFile = path.join(home, '.heroku_repl_state')
export const maxHistory = 1000

/**
 * Reads and writes the REPL's files in the home directory: the command
 * history, and the values saved by `set` between sessions.
 */
export class ReplStorage {
  /**
   * The history of the REPL commands used, most recent first, as readline keeps it
   */
  history: string[] = []
  /**
   * The write stream for the history file
   */
  private historyStream: fs.WriteStream | undefined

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
  protected fsCreateWriteStream(path: string, options: any): fs.WriteStream {
    return fs.createWriteStream(path, options)
  }

  protected fsExistsSync(path: string): boolean {
    return fs.existsSync(path)
  }

  // eslint-disable-next-line no-undef
  protected fsReadFileSync(path: string, encoding: BufferEncoding): string {
    return fs.readFileSync(path, encoding)
  }

  protected fsWriteFileSync(path: string, data: string): void {
    fs.writeFileSync(path, data, 'utf8')
  }

  /**
   * Loads the history from the history file.
   *
   * @returns {void}
   */
  loadHistory(): void {
    if (this.fsExistsSync(historyFile)) {
      const lines = this.fsReadFileSync(historyFile, 'utf8')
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
    this.historyStream = this.fsCreateWriteStream(historyFile, {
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
    if (!this.fsExistsSync(stateFile)) {
      return undefined
    }

    try {
      const state = JSON.parse(this.fsReadFileSync(stateFile, 'utf8'))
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
    this.fsWriteFileSync(stateFile, JSON.stringify(Object.fromEntries(values)))
  }
}
