import {APIClient, vars} from '@heroku-cli/command'
import {getAuth, removeAuth} from '@heroku-cli/command/lib/credential-manager.js'
import * as Heroku from '@heroku-cli/schema'
import {
  credentialServiceForHost,
  DEFAULT_API_HOST,
  getStorageConfig,
  isMissingCredentialError,
  type LoginStateLocation,
  writeLoginState,
} from '@heroku/heroku-credential-manager'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {parse, stringify} from 'yaml'

export interface AccountEntry {
  name?: string
  username: string
}

export interface IAccountsWrapper {
  add(name: string, username: string, password?: string): void
  current(heroku: APIClient): Promise<null | string>
  currentNetrc(): Promise<null | string>
  getStorageConfig(): ReturnType<typeof getStorageConfig>
  list(): AccountEntry[]
  remove(name: string): Promise<void>
  set(account: AccountEntry, dataDir: string): Promise<void>
  writeLoginState(location: LoginStateLocation, account: string): Promise<void>
}

/** An alias file. `host` is the API host the alias was added on; files written before it was recorded have none. */
interface AliasFile extends Heroku.Account {
  host?: string
  password?: string
}

export class AccountsWrapper implements IAccountsWrapper {
  private netrc: any

  /** Saves an alias for the account logged in to the current API host, recording that host. */
  add(name: string, username: string, password?: string): void {
    fs.mkdirSync(this.accountsDir(), {recursive: true})

    const host = vars.apiHost
    const content: Record<string, string> = password === undefined
      ? {username, host} // eslint-disable-line perfectionist/sort-objects
      : {username, password, host} // eslint-disable-line perfectionist/sort-objects

    this.writeAccountFile(name, content)
  }

  async current(heroku: APIClient): Promise<null | string> {
    const config = this.getStorageConfig()
    if (config.credentialStore) {
      const authEntry = await heroku.getAuthEntry()
      const current = this.list().find(a => a.username === authEntry?.account)
      return current && current.name ? current.name : null
    }

    return this.currentNetrc()
  }

  /** The alias whose email is the netrc login for the current API host. */
  async currentNetrc(): Promise<null | string> {
    const netrcInstance = await this.initNetrc()
    const machine = netrcInstance.machines[vars.apiHost]
    if (machine) {
      const current = this.list().find(a => a.username === machine.login)
      return current && current.name ? current.name : null
    }

    return null
  }

  getStorageConfig() {
    return getStorageConfig()
  }

  list(): AccountEntry[] {
    const basedir = this.accountsDir()
    try {
      return fs.readdirSync(basedir)
        .filter(name => this.account(name).username)
        .map(name => ({name, username: this.account(name).username}))
    } catch {
      return []
    }
  }

  /**
   * Deletes the alias. In keychain mode, also removes the account's credential for the current API host (and its Git
   * host); credentials the account has on other hosts stay in the native store. Keychain mode refuses an alias added on
   * a different host, so it never deletes a credential the alias wasn't saved for.
   */
  async remove(name: string): Promise<void> {
    const config = this.getStorageConfig()

    if (config.credentialStore) {
      // Keychain mode
      const alias = this.readAlias(name)
      const host = vars.apiHost
      this.assertAddedFor(name, alias, host)
      await removeAuth(alias.username, this.credentialHosts(host), credentialServiceForHost(host))
      fs.unlinkSync(path.join(this.accountsDir(), name))
      return
    }

    // Netrc mode
    fs.unlinkSync(path.join(this.accountsDir(), name))
  }

  /**
   * Makes the alias the current account on the current API host.
   *
   * Keychain mode: checks that the account has a credential for that host, then writes the host's login state.
   * Netrc mode: refuses an alias added on a different host (a file with no recorded host counts as production) or one
   * saved without a token, then writes the alias's token to the host's API and Git netrc machines.
   */
  async set(account: AccountEntry, dataDir: string): Promise<void> {
    const config = this.getStorageConfig()

    if (account.name) {
      const host = vars.apiHost

      if (config.credentialStore) {
        // Keychain mode: only update login state, skip netrc
        const email = this.getAliasEmail(account.name)
        if (!email) {
          throw new Error(`We can't find the alias file for ${account.name}.`)
        }

        const service = credentialServiceForHost(host)
        await this.assertLoggedIn(account.name, email, host, service)
        await this.writeLoginState({dataDir, service}, email)
        return
      }

      // Netrc mode: write the alias's token to the current host's netrc machines
      const current = this.readAlias(account.name)
      this.assertAddedFor(account.name, current, host)
      if (!current.password) {
        throw new Error(`${account.name} has no saved token. Run heroku login to log in as ${current.username}.`)
      }

      const netrcInstance = await this.initNetrc()
      for (const machine of this.credentialHosts(host)) {
        netrcInstance.machines[machine] = {login: current.username, password: current.password}
      }

      await netrcInstance.save()
    }
  }

  async writeLoginState(location: LoginStateLocation, account: string): Promise<void> {
    return writeLoginState(location, account)
  }

  private account(name: string): AliasFile {
    const file = fs.readFileSync(path.join(this.accountsDir(), name), 'utf8')
    const account = parse(file)
    this.convertRubySymbols(account)
    return account
  }

  private accountsDir(): string {
    return path.join(this.configDir(), 'accounts')
  }

  /** Fails unless the alias was added on `host`. A file with no recorded host was added on production. */
  private assertAddedFor(name: string, alias: AliasFile, host: string): void {
    const aliasHost = alias.host ?? DEFAULT_API_HOST
    if (aliasHost.toLowerCase() !== host.toLowerCase()) {
      throw new Error(`${name} was added for ${aliasHost}, but the CLI is using ${host}. Point the CLI at ${aliasHost}, then run this again.`)
    }
  }

  /**
   * Fails unless `email` has a non-empty stored credential for `host`, so `set` never makes an account current where it
   * can't authenticate.
   */
  private async assertLoggedIn(alias: string, email: string, host: string, service: string): Promise<void> {
    const notLoggedIn = new Error(`${alias} (${email}) isn't logged in to ${host}. Run heroku login to add it.`)
    let token: string | undefined
    try {
      ({token} = await getAuth(email, host, service))
    } catch (error) {
      if (isMissingCredentialError(error)) {
        throw notLoggedIn
      }

      throw error
    }

    if (!token) {
      throw notLoggedIn
    }
  }

  private configDir() {
    const legacyDir = path.join(os.homedir(), '.heroku')
    if (fs.existsSync(legacyDir)) {
      return legacyDir
    }

    return path.join(os.homedir(), '.config', 'heroku')
  }

  private convertRubySymbols(account: any): void {
    if (account[':username']) {
      account.username = account[':username']
      account.password = account[':password']
      delete account[':username']
      delete account[':password']
    }
  }

  /** The hosts `heroku login` saves a credential for `apiHost` under: the API host and, when it has one, its Git host. */
  private credentialHosts(apiHost: string): string[] {
    const gitHost = vars.credentialGitHost
    return gitHost ? [apiHost, gitHost] : [apiHost]
  }

  private getAliasEmail(alias: string): string | undefined {
    try {
      const filePath = path.join(this.accountsDir(), alias)

      if (!fs.existsSync(filePath)) {
        return
      }

      const file = fs.readFileSync(filePath, 'utf8')
      const account = parse(file)
      this.convertRubySymbols(account)

      return account.username ?? undefined
    } catch {
      return undefined
    }
  }

  private async initNetrc() {
    if (!this.netrc) {
      const NetrcModule = await import('netrc-parser')
      const NetrcClass = (NetrcModule as any).Netrc || (NetrcModule as any).default.constructor
      this.netrc = new NetrcClass()
      await this.netrc.load()
    }

    return this.netrc
  }

  /** Reads an alias file, failing if it is missing or has no username. */
  private readAlias(name: string): AliasFile & {username: string} {
    let alias: AliasFile
    try {
      alias = this.account(name)
    } catch {
      throw new Error(`We can't find the alias file for ${name}.`)
    }

    if (!alias?.username) {
      throw new Error(`We can't find the alias file for ${name}.`)
    }

    return alias as AliasFile & {username: string}
  }

  private writeAccountFile(name: string, content: Record<string, string>): void {
    const filePath = path.join(this.accountsDir(), name)
    fs.writeFileSync(filePath, stringify(content), 'utf8')
    fs.chmodSync(filePath, 0o600)
  }
}

// Default export for convenience
export default new AccountsWrapper()
