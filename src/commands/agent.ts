import {Command, flags} from '@heroku-cli/command'
import {LOGIN_TEMPLATES} from '@heroku-cli/command/lib/login-templates.js'
import * as Heroku from '@heroku-cli/schema'
import * as color from '@heroku/heroku-cli-util/color'
import {spawn} from 'node:child_process'
import {basename} from 'node:path'

import {appIds, scopeFrom} from '../lib/authorizations/scopes.js'
import {registerShutdownParticipant, type ShutdownSignal} from '../lib/process-shutdown.js'

// After a signal to heroku agent, how long the command has to exit before the token is revoked anyway
const GRACE_MS = 10_000
const SIGNAL_NUMBERS: Partial<Record<NodeJS.Signals, number>> = {SIGHUP: 1, SIGINT: 2, SIGTERM: 15}

type DerivedAuthorization = Heroku.OAuthAuthorization & {apps?: Array<{id?: string; name?: string}> | null}

// E4 (token-scopes): a narrower token. A token made from your login, narrower and short-lived, for one command (an AI
// agent, a script), revoked when it ends.
export default class Agent extends Command {
  static description = `run a command with a short-lived token limited to apps
The token is made from your login and can only be narrower. The command gets it in HEROKU_API_KEY, and it is revoked when the command ends.
This isn't a sandbox: the command runs as you, so it can still read your login (for example with env -u HEROKU_API_KEY heroku auth:token).`
  static examples = [
    color.command('heroku agent --template deploy --app my-app -- claude'),
    color.command('heroku agent --scope app:selected.logs.read --app my-app --ttl 600 -- ./triage.sh'),
  ]
  static flags = {
    app: flags.string({char: 'a', description: 'limit the token to this app (repeatable); needs --template or a granular --scope', multiple: true}),
    scope: flags.string({
      char: 's',
      description: 'the scopes, comma-separated, over the apps in --app (example: app:selected.dynos.write,app:selected.logs.read); within your login\'s',
      exclusive: ['template'],
    }),
    template: flags.string({description: `the scopes of a template, over the apps in --app: ${LOGIN_TEMPLATES.join(', ')}`, exclusive: ['scope']}),
    ttl: flags.integer({
      default: 3600, description: 'seconds the token lives, at most 86400 (never past your login\'s token)', max: 86_400, min: 1,
    }),
  }
  static usage = 'agent [--template <name> | --scope <scopes>] [--app <app>...] [--ttl <seconds>] -- <command> [args...]'

  async run(): Promise<void> {
    // Everything after `--` is the command, untouched by flag parsing.
    const sep = this.argv.indexOf('--')
    const command = sep === -1 ? [] : this.argv.slice(sep + 1)
    const {flags} = await this.parse(Agent, sep === -1 ? this.argv : this.argv.slice(0, sep))
    if (command.length === 0) this.error('Name the command after --: heroku agent --template deploy --app my-app -- <command>')
    if (!flags.scope && !flags.template) this.error('Name the scopes with --template or --scope: the token can only be narrower than your login')

    const scope = scopeFrom(flags.scope, flags.template, flags.app)
    const apps = await appIds(this.heroku, flags.app)

    const {body: auth} = await this.heroku.post<DerivedAuthorization>('/oauth/authorizations', {
      body: {
        apps, derived: true, description: `heroku agent: ${basename(command[0])}`, expires_in: flags.ttl, scope,
      },
    })
    const token = auth.access_token?.token
    if (!auth.id || !token) this.error('api made no token')

    const reach = auth.apps?.length ? auth.apps.map(a => a.name).join(', ') : (scope ?? []).join(', ')
    const expires = auth.access_token?.expires_in ? `${auth.access_token.expires_in}s` : 'never'
    this.logToStderr(`heroku agent: a token for ${reach} (expires in ${expires}), revoked when ${basename(command[0])} exits`)

    // Once: on the command's exit, or from the CLI's shutdown after a signal
    const {id} = auth
    let revoking: Promise<void> | undefined
    const revoke = () => {
      revoking ??= this.revoke(id)
      return revoking
    }

    let code: number
    try {
      code = await runWithToken(command, token, revoke)
    } finally {
      await revoke()
    }

    if (code !== 0) this.exit(code)
  }

  // With the login: the token it made may already be gone, or expired
  private async revoke(id: string): Promise<void> {
    try {
      await this.heroku.delete(`/oauth/authorizations/${encodeURIComponent(id)}`)
      this.logToStderr('heroku agent: token revoked')
    } catch (error) {
      const status = (error as {http?: {statusCode?: number}}).http?.statusCode
      if (status === 404) return
      this.warn(`Couldn't revoke the token (${(error as Error).message}). Revoke it: heroku authorizations:revoke ${id}`)
    }
  }
}

// Runs the command with the token and resolves with its exit code (128 + the signal's number when a signal ended it,
// as a shell reports it). A signal to heroku agent (a kill, a closed terminal) goes on to the command; the CLI's
// shutdown, which ends the process after a signal, waits while the command exits (up to GRACE_MS) and the token is
// revoked. At a terminal, Ctrl-C reaches the command already, so SIGINT isn't sent twice. SIGKILL can't be caught:
// then the token lives until it expires.
function runWithToken(command: string[], token: string, revoke: () => Promise<void>): Promise<number> {
  const env: NodeJS.ProcessEnv = {...process.env, HEROKU_API_KEY: token}
  delete env.HEROKU_API_TOKEN

  return new Promise<number>((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), {env, stdio: 'inherit'})
    const ended = new Promise<void>(done => {
      child.once('exit', () => done())
      child.once('error', () => done())
    })
    const unregister = registerShutdownParticipant(async (signal: ShutdownSignal) => {
      if (signal !== 'SIGINT' || !process.stdin.isTTY) child.kill(signal)
      await Promise.race([ended, new Promise<void>(done => {
        setTimeout(done, GRACE_MS).unref()
      })])
      await revoke()
    })

    child.once('error', (error: Error) => {
      unregister()
      reject(error)
    })
    child.once('exit', (code: null | number, signal: NodeJS.Signals | null) => {
      unregister()
      resolve(code ?? 128 + (signal ? SIGNAL_NUMBERS[signal] ?? 0 : 0))
    })
  })
}
