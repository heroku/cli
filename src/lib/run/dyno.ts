/* eslint-disable @typescript-eslint/ban-ts-comment */
/* eslint-disable @typescript-eslint/no-explicit-any */
import {APIClient, type IOptions} from '@heroku-cli/command'
import {type Notification, notify} from '@heroku-cli/notifications'
import * as color from '@heroku/heroku-cli-util/color'
import {HerokuSDK} from '@heroku/sdk'
import {dynoExtensions} from '@heroku/sdk/extensions/platform'
import {Dyno as SDKDyno} from '@heroku/types/3.sdk'
import {ux} from '@oclif/core/ux'
import debugFactory from 'debug'
import {spawn} from 'node:child_process'
import * as https from 'node:https'
import * as net from 'node:net'
import {Duplex, Transform} from 'node:stream'
import * as tls from 'node:tls'
import * as tty from 'node:tty'
import {URL} from 'node:url'

import {apiClientOptions, createSDK} from '../sdk.js'
import {buildEnvFromFlag} from './helpers.js'

const debug = debugFactory('heroku:run')
// Single-quote a string for a POSIX shell.
const shellQuote = (s: string) => `'${s.replaceAll("'", String.raw`'\''`)}'`

export interface DynoOpts {
  app: string
  attach?: boolean
  command: string
  dyno?: string
  env?: string
  'exit-code'?: boolean
  heroku: APIClient
  listen?: boolean
  'no-tty'?: boolean
  notificationSubtitle?: string
  notify?: boolean
  sdk?: Pick<HerokuSDK<readonly [typeof dynoExtensions]>, 'platform'>
  showStatus?: boolean
  size?: string
  // The app's stack name, if the caller has already looked it up. Used with exit-code.
  stack?: string
  type?: string
}

interface HerokuApiClientRun extends APIClient {
  options: IOptions & {
    rejectUnauthorized?: boolean
  }
}

export default class Dyno extends Duplex {
  dyno?: Partial<SDKDyno>
  heroku: HerokuApiClientRun
  input: any
  legacyUri?: {[key: string]: any}
  p: any
  reject?: (reason?: any) => void
  resolve?: (value?: unknown) => void
  sdk: Pick<HerokuSDK<readonly [typeof dynoExtensions]>, 'platform'>
  unpipeStdin: any
  uri?: URL
  useSSH: any
  private _notified?: boolean
  private _startedAt?: number

  constructor(public opts: DynoOpts) {
    super()
    this.cork()
    this.opts = opts
    this.heroku = opts.heroku
    this.sdk = opts.sdk ?? createSDK(opts.heroku, {extensions: [dynoExtensions]})

    if (this.opts.showStatus === undefined) {
      this.opts.showStatus = true
    }
  }

  get _useSSH(): boolean | undefined {
    return this.uri
      ? (this.uri.protocol === 'http:' || this.uri.protocol === 'https:')
      : undefined
  }

  // With --exit-code, append an echo of the exit status that _readData looks for.
  // The sh -c wrapping below works around runtime behavior on container apps (heroku/cli#1624).
  // Remove it once the runtime runs one-off commands under a shell or reports the exit status itself.
  async _buildCommand(): Promise<string> {
    if (!this.opts['exit-code']) return this.opts.command
    // Keep a space before `;` so the first token stays a bare process type the runtime can resolve.
    const command = `${this.opts.command} ; echo "\uFFFF heroku-command-exit-status: $?"`
    if (this.opts.dyno) return command

    // On container apps whose image has an exec-form ENTRYPOINT, the runtime doesn't use a
    // shell: it splits the command into words and passes them to the ENTRYPOINT, so `;` and
    // `$?` would break. Run the command under `sh -c` instead, unless its first word is a
    // process type, which the runtime resolves to the process's own command.
    // A failed lookup doesn't stop the run: the command is sent unwrapped, as before. Wrapping
    // without the formation could turn a process type into `sh -c 'worker …'`, which can't run.
    const stack = this.opts.stack ?? await this.sdk.platform.app.info(this.opts.app).then(
      app => app.stack?.name,
      (error: unknown): undefined => {
        debug('exit-code: app lookup failed, not wrapping the command: %O', error)
      },
    )
    if (stack !== 'container') return command

    const processTypes: Array<string | undefined> | undefined = await this.sdk.platform.formation.list(this.opts.app).then(
      formation => formation.map(f => f.type),
      (error: unknown): undefined => {
        debug('exit-code: formation lookup failed, not wrapping the command: %O', error)
      },
    )
    if (!processTypes) return command
    // A plain whitespace split, not shell parsing: a quoted first word or `VAR=x cmd` won't match.
    const firstWord = this.opts.command.trim().split(/\s+/)[0]
    if (processTypes.includes(firstWord)) {
      debug('exit-code: %s is a process type, not wrapping the command', firstWord)
      return command
    }

    debug('exit-code: container app, wrapping the command in sh -c')
    return `sh -c ${shellQuote(command)}`
  }

  _connect() {
    return new Promise((resolve, reject) => {
      this.resolve = resolve
      this.reject = reject

      // @ts-ignore
      const options: https.RequestOptions & {rejectUnauthorized?: boolean} = this.legacyUri
      options.headers = {Connection: 'Upgrade', Upgrade: 'tcp'}
      options.rejectUnauthorized = false
      const r = https.request(options)
      r.end()

      r.on('error', this.reject)

      r.on('response', response => {
        const {statusCode} = response
        if (statusCode === 403) {
          r.destroy()
          this.reject?.(new Error("You can't access this space from your IP address. Contact your team admin."))
        }
      })
      r.on('upgrade', (_, remote) => {
        const s = net.createServer(client => {
          client.on('end', () => {
            s.close()
            // @ts-ignore
            this.resolve()
          })
          client.on('connect', () => s.close())

          client.on('error', () => this.reject)
          remote.on('error', () => this.reject)

          client.setNoDelay(true)
          remote.setNoDelay(true)

          remote.on('data', (data: any) => client.write(data))
          client.on('data', data => remote.write(data))
        })

        s.listen(0, 'localhost', () => this._handle(s))
        // abort the request when the local pipe server is closed
        s.on('close', () => {
          r.abort()
        })
      })
    })
  }

  async _doStart(): Promise<void> {
    const command = await this._buildCommand()

    try {
      const dyno = await this.sdk.platform.dyno.run(this.opts.app, command, {
        attach: this.opts.attach,
        // When `dyno` is set (run:inside), the SDK routes through postRun, which builds its
        // own per-call client from `clientOptions`; thread the CLI token/baseUrl in so it is
        // not lost. Harmless on the non-dyno path where the SDK-level client already carries them.
        clientOptions: apiClientOptions(this.opts.heroku),
        dyno: this.opts.dyno,
        env: this._env(),
        // No `exitCode`: _buildCommand already appends the exit-status echo, and on container
        // apps it has to go inside the sh -c wrapping, where the SDK's wouldn't.
        forceNoTTY: this.opts['no-tty'],
        size: this.opts.size,
        type: this.opts.type,
      })
      this.dyno = dyno

      // Show status after dyno is created (after any 2FA prompt)
      if (this.opts.showStatus) {
        ux.action.start(`Running ${color.code(this.opts.command)} on ${color.app(this.opts.app)}`)
      }

      if (this.opts.attach || this.opts.dyno) {
        if (this.dyno.name && this.opts.dyno === undefined) {
          this.opts.dyno = this.dyno.name
        }

        await this.attach()
      } else if (this.opts.showStatus) {
        ux.action.stop(this._status('done'))
      }
    } finally {
      ux.action.stop()
    }
  }

  _env() {
    const c: {[key: string]: any} = this.opts.env ? buildEnvFromFlag(this.opts.env) : {}
    c.TERM = process.env.TERM
    if (tty.isatty(1)) {
      c.COLUMNS = process.stdout.columns
      c.LINES = process.stdout.rows
    }

    return c
  }

  _handle(localServer: net.Server) {
    const addr = localServer.address() as net.AddressInfo
    const host = addr.address
    const {port} = addr
    let lastErr = ''

    // does not actually uncork but allows error to be displayed when attempting to read
    this.uncork()
    if (this.opts.listen) {
      ux.stdout(`listening on port ${host}:${port} for ssh client`)
    } else {
      const params = [host, '-p', port.toString(), '-oStrictHostKeyChecking=no', '-oUserKnownHostsFile=/dev/null', '-oServerAliveInterval=20']

      // Debug SSH
      if (this._isDebug()) {
        params.push('-vvv')
      }

      const stdio: Array<('pipe' | number)> = [0, 1, 'pipe']
      if (this.opts['exit-code']) {
        stdio[1] = 'pipe'
        if (process.stdout.isTTY) {
          // force tty
          params.push('-t')
        }
      }

      const sshProc = spawn('ssh', params, {stdio})

      // only receives stdout with --exit-code
      if (sshProc.stdout) {
        sshProc.stdout.setEncoding('utf8')
        sshProc.stdout.on('data', this._readData())
      }

      sshProc.stderr?.on('data', data => {
        lastErr = data.toString()

        // suppress host key and permission denied messages
        const messages = [
          "Warning: Permanently added '[127.0.0.1]",
        ]

        const killMessages = [
          'too many authentication failures',
          'No more authentication methods to try',
          'Permission denied (publickey).',
        ]
        if (this._isDebug() || [...killMessages, ...messages].some(message => data.includes(message))) {
          process.stderr.write(data)
        }

        if (killMessages.some(message => data.includes(message))) {
          sshProc.kill()
          localServer.close()
          this.reject?.(lastErr)
        }
      })
      sshProc.on('close', () => {
        // there was a problem connecting with the ssh key
        if (lastErr.length > 0 && lastErr.includes('Permission denied')) {
          const msgs = ['There was a problem connecting to the dyno.']
          if (process.env.SSH_AUTH_SOCK) {
            msgs.push('Confirm that your ssh key is added to your agent by running `ssh-add`.')
          }

          msgs.push('Check that your ssh key has been uploaded to heroku with `heroku keys:add`.')
          // eslint-disable-next-line unicorn/no-array-push-push
          msgs.push(`See ${color.info('https://devcenter.heroku.com/articles/one-off-dynos#shield-private-spaces')}`)
          ux.error(msgs.join('\n'))
        }

        // cleanup local server
        localServer.close()
      })
      this.p
        .then(() => sshProc.kill())
        .catch(() => sshProc.kill())
    }

    this._notify()
  }

  _isDebug() {
    const debug = process.env.HEROKU_DEBUG
    return debug && (debug === '1' || debug.toUpperCase() === 'TRUE')
  }

  _notify() {
    try {
      if (this._notified) return
      this._notified = true
      if (!this.opts.notify) return
      // only show notifications if dyno took longer than 20 seconds to start
      // @ts-ignore
      if (Date.now() - this._startedAt < 1000 * 20) return

      const notification = {
        message: 'dyno is up',
        subtitle: this.opts.notificationSubtitle || `heroku run ${this.opts.command}`,
        title: this.opts.app,
      } as Notification

      notify(notification)
    } catch (error: unknown) {
      ux.warn(error as Error)
    }
  }

  _read() {
    if (this.useSSH) {
      throw new Error('Cannot read stream from ssh dyno')
    }
    // do not need to do anything to handle Readable interface
  }

  _readData(c?: tls.TLSSocket) {
    let firstLine = true
    return (data: string) => {
      debug('input: %o', data)
      // discard first line
      if (c && firstLine) {
        if (this.opts.showStatus) ux.action.stop(this._status('up'))
        firstLine = false
        this._readStdin(c)
        return
      }

      this._notify()

      // carriage returns break json parsing of output
      if (!process.stdout.isTTY) {
        data = data.replaceAll('\r\n', '\n')
      }

      const exitCode = data.match(/\uFFFF heroku-command-exit-status: (\d+)/m)
      if (exitCode) {
        debug('got exit code: %d', exitCode[1])
        this.push(data.replace(/^\uFFFF heroku-command-exit-status: \d+$\n?/m, ''))
        const code = Number.parseInt(exitCode[1], 10)
        if (code === 0) {
          // @ts-ignore
          this.resolve()
        } else {
          const err: Error & {exitCode?: number} = new Error(`Process exited with code ${color.failure(code.toString())}`)
          err.exitCode = code
          // @ts-ignore
          this.reject(err)
        }

        return
      }

      this.push(data)
    }
  }

  _readStdin(c: tls.TLSSocket) {
    this.input = c
    const {stdin} = process
    stdin.setEncoding('utf8')

    // without this the CLI will hang on rake db:migrate
    // until a character is pressed
    if (stdin.unref) {
      stdin.unref()
    }

    if (!this.opts['no-tty'] && tty.isatty(0)) {
      // @ts-ignore
      stdin.setRawMode(true)
      stdin.pipe(c)
      let sigints: any[] = []
      stdin.on('data', c => {
        if (c.toString() === '\u0003') {
          sigints.push(Date.now())
        }

        sigints = sigints.filter(d => d > Date.now() - 1000)

        if (sigints.length >= 4) {
          ux.error('forcing dyno disconnect', {exit: 1})
        }
      })
    } else {
      stdin.pipe(new Transform({
        flush: done => c.write('\u0004', done),
        objectMode: true,
        transform: (chunk, _, next) => c.write(chunk, next),
      }))
    }

    this.uncork()
  }

  _rendezvous() {
    return new Promise((resolve, reject) => {
      this.resolve = resolve
      this.reject = reject

      if (this.opts.showStatus) {
        ux.action.status = this._status('starting')
      }

      // @ts-ignore
      const c = tls.connect(Number.parseInt(this.uri.port, 10), this.uri.hostname, {
        rejectUnauthorized: this.heroku.options.rejectUnauthorized,
      })
      c.setTimeout(1000 * 60 * 60)
      c.setEncoding('utf8')
      c.on('connect', () => {
        debug('dyno connect')
        // @ts-ignore eslint-disable-next-line no-unsafe-optional-chaining
        const pathnameWithSearchParams = this.uri.pathname + this.uri.search
        c.write(pathnameWithSearchParams.slice(1) + '\r\n', () => {
          if (this.opts.showStatus) {
            if (process.env.TERM === 'dumb') {
              ux.action.stop(this._status('connecting'))
              ux.action.start(`Running ${color.code(this.opts.command)} on ${color.app(this.opts.app)}`)
            } else {
              ux.action.status = this._status('connecting')
            }
          }
        })
      })
      c.on('data', this._readData(c))
      c.on('close', () => {
        debug('dyno connection close')
        if (this.opts['exit-code']) {
          this.reject!(new Error('No exit code returned'))
        } else {
          this.resolve!()
        }

        if (this.unpipeStdin) {
          this.unpipeStdin()
        }
      })
      c.on('error', this.reject)
      c.on('timeout', () => {
        debug('dyno timeout')
        c.end()
        // @ts-ignore
        this.reject(new Error('timed out'))
      })
      process.once('SIGINT', () => c.end())
    })
  }

  async _ssh(): Promise<unknown> {
    // Polls `dyno.info` past the post-creation 404 race and waits
    // for the dyno to reach a runnable state. The SDK helper handles
    // both concerns; `onPoll` updates the spinner status live so the
    // user sees `starting → up` transitions on the existing
    // "Running <cmd> on <app>" spinner started by `_doStart`.
    //
    // `attempts: 60` matches the prior code's effective behavior:
    // it reset its retry budget on every 2xx, so state-polling
    // (`down` → `idle` → `starting`) was effectively uncapped. The
    // single shared budget here trades that for a hard ceiling;
    // 60s is comfortably above typical shielded-space provisioning.
    const {platform} = this.sdk
    const dyno = await platform.dyno.waitForInfo(this.opts.app, this.opts.dyno!, {
      attempts: 60,
      onPoll: polled => {
        this.dyno = polled
        if (this.opts.showStatus) {
          ux.action.status = this._status(polled.state)
        }
      },
      states: ['starting', 'up'],
    })
    // `this.dyno` was already updated by the final `onPoll` (the
    // helper fires onPoll before the state check returns), but the
    // helper's return value is the canonical reference; assign it
    // here as belt-and-suspenders so callers reading `this.dyno`
    // synchronously after `_ssh` resolves get a defined value even
    // if `onPoll` is ever skipped on the matching attempt.
    this.dyno = dyno
    if (this.opts.showStatus) {
      ux.action.stop(this._status(dyno.state))
    }

    return this._connect()
  }

  _status(status: string | undefined) {
    // @ts-ignore
    const size = this.dyno.size > 0 ? ` (${this.dyno.size})` : ''
    // @ts-ignore
    return `${status}, ${this.dyno.name || this.opts.dyno}${size}`
  }

  _write(chunk: any, encoding: any, callback: any) {
    if (this.useSSH) {
      throw new Error('Cannot write stream to ssh dyno')
    }

    if (!this.input) throw new Error('no input')
    this.input.write(chunk, encoding, callback)
  }

  // Attaches stdin/stdout to dyno
  attach() {
    this.pipe(process.stdout)
    if (this.dyno && this.dyno.attach_url) {
      this.uri = new URL(this.dyno.attach_url)
      this.legacyUri = new URL(this.dyno.attach_url)
    }

    this.p = this._useSSH ? this._ssh() : this._rendezvous()

    return this.p.then(() => {
      this.end()
    })
  }

  // Starts the dyno
  async start() {
    this._startedAt = Date.now()
    await this._doStart()
  }
}
