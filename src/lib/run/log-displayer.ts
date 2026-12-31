import {APIClient} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {ux} from '@oclif/core/ux'
import {EventSource} from 'eventsource'
import {HttpsProxyAgent} from 'https-proxy-agent'

import {getGenerationByAppId} from '../apps/generation.js'
import {LogSession} from '../types/fir.js'
import colorize from './colorize.js'

interface LogDisplayerOptions {
  app: string,
  dyno?: string
  lines?: number
  since?: Date
  source?: string
  tail: boolean
  type?: string
}

// Heroku log lines start with an RFC3339 timestamp, for example
// 2024-10-17T22:23:22.209776+00:00 app[web.1]: message
const logTimestampPattern = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/

export function logLineWithinSince(line: string, since: Date): boolean {
  const match = logTimestampPattern.exec(line)
  if (!match) return true

  const timestamp = Date.parse(match[1])
  if (Number.isNaN(timestamp)) return true

  return timestamp >= since.getTime()
}

export class LogDisplayer {
  private heroku: APIClient

  constructor(heroku: APIClient) {
    this.heroku = heroku
  }

  public createEventSourceInstance(url: string, options?: any): EventSource {
    return new EventSource(url, options)
  }

  async display(options: LogDisplayerOptions): Promise<void> {
    this.setupProcessHandlers()

    const firApp = (await this.getGenerationByAppId(options)) === 'fir'
    const isTail = firApp || options.tail

    const requestBodyParameters = this.buildRequestBodyParameters(firApp, options)

    let recreateLogSession = false
    do {
      const logSession = await this.createLogSession(requestBodyParameters, options.app)

      try {
        await this.readLogs(
          logSession.logplex_url,
          isTail,
          firApp ? Number(process.env.HEROKU_LOG_STREAM_TIMEOUT || '15') * 60 * 1000 : undefined,
          options.since,
        )
      } catch (error: unknown) {
        const {message} = error as Error
        if (message === 'Fir log stream timeout')
          recreateLogSession = true
        else
          ux.error(message, {exit: 1})
      }
    } while (recreateLogSession)
  }

  private buildRequestBodyParameters(firApp: boolean, options: LogDisplayerOptions): Record<string, any> {
    const requestBodyParameters = {
      source: options.source,
    }

    if (firApp) {
      process.stderr.write(color.info('Fetching logs...\n\n'))
      Object.assign(requestBodyParameters, {
        dyno: options.dyno,
        type: options.type,
      })
    } else {
      Object.assign(requestBodyParameters, {
        dyno: options.dyno || options.type,
        lines: options.lines,
        tail: options.tail,
      })
    }

    return requestBodyParameters
  }

  private async createLogSession(requestBodyParameters: Record<string, any>, app: string): Promise<LogSession> {
    const {body: logSession} = await this.heroku.post<LogSession>(`/apps/${app}/log-sessions`, {
      body: requestBodyParameters,
      headers: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
    })
    return logSession
  }

  private async getGenerationByAppId(options: LogDisplayerOptions): Promise<string> {
    const generation = await getGenerationByAppId(options.app, this.heroku)
    return generation || ''
  }

  private readLogs(logplexURL: string, isTail: boolean, recreateSessionTimeout?: number, since?: Date): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const userAgent = process.env.HEROKU_DEBUG_USER_AGENT || 'heroku-run'
      const proxy = process.env.https_proxy || process.env.HTTPS_PROXY

      // Custom fetch function to handle headers and proxy
      // eslint-disable-next-line no-undef
      const customFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers)
        headers.set('User-Agent', userAgent)

        // eslint-disable-next-line no-undef
        const fetchOptions: RequestInit & {agent?: any} = {
          ...init,
          headers,
        }

        // If proxy is set, use https-proxy-agent
        if (proxy) {
          const proxyAgent = new HttpsProxyAgent(proxy)
          fetchOptions.agent = proxyAgent
        }

        return fetch(input, fetchOptions)
      }

      const es = this.createEventSourceInstance(logplexURL, {
        fetch: customFetch,
      })

      es.addEventListener('error', (err: Event) => {
        // The new eventsource package provides message and code properties on errors
        const errorEvent = err as any
        if (errorEvent && (errorEvent.code || errorEvent.message)) {
          const msg = (isTail && (errorEvent.code === 404 || errorEvent.code === 403))
            ? 'Log stream timed out. Please try again.'
            : `Logs eventsource failed with: ${errorEvent.code}${errorEvent.message ? ` ${errorEvent.message}` : ''}`
          reject(new Error(msg))
          es.close()
        }

        if (!isTail) {
          resolve()
          es.close()
        }

        // should only land here if --tail and no error status or message
      })

      es.addEventListener('message', (e: MessageEvent) => {
        for (const line of e.data.trim().split(/\n+/)) {
          // Keep lines with no timestamp so partial or non-syslog lines are not dropped.
          if (since && !logLineWithinSince(line, since)) continue
          ux.stdout(colorize(line))
        }
      })

      if (isTail && recreateSessionTimeout) {
        setTimeout(() => {
          reject(new Error('Fir log stream timeout'))
          es.close()
        }, recreateSessionTimeout)
      }
    })
  }

  private setupProcessHandlers(): void {
    process.stdout.on('error', err => {
      if (err.code === 'EPIPE') {
        // eslint-disable-next-line n/no-process-exit, unicorn/no-process-exit
        process.exit(0)
      } else {
        ux.error(err.stack, {exit: 1})
      }
    })
  }
}

// Default export for backward compatibility
export default async function logDisplayer(heroku: APIClient, options: LogDisplayerOptions): Promise<void> {
  const displayer = new LogDisplayer(heroku)
  await displayer.display(options)
}
