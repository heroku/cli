import type {SpanExporter} from '@opentelemetry/sdk-trace-base'

import {OTLPTraceExporter} from '@opentelemetry/exporter-trace-otlp-http'
import {
  createOtlpNetworkExportDelegate,
  type ExportResponse,
  getSharedConfigurationDefaults,
  type IExporterTransport,
  OTLPExporterBase,
} from '@opentelemetry/otlp-exporter-base'
import {JsonTraceSerializer} from '@opentelemetry/otlp-transformer'
import {HttpsProxyAgent} from 'https-proxy-agent'
import https from 'node:https'

import {telemetryDebug} from './telemetry-config.js'

/**
 * The headers that send the user's token to Backboard, which uses it to tie
 * spans to their account. None without a token: Backboard takes the spans as
 * anonymous, as it did when the header was "Bearer undefined".
 */
export function authorizationHeaders(token?: string): Record<string, string> {
  return token ? {Authorization: `Bearer ${token}`} : {}
}

/**
 * The proxy to send a request for url through, from the variables the
 * CLI's API requests read (through http-call): HTTPS_PROXY, then
 * HTTP_PROXY, either in lower case, skipped for hosts NO_PROXY matches.
 * Undefined if there's no proxy for url.
 */
export function proxyFor(url: URL, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy
  if (!proxy) return undefined

  const noProxy = (env.NO_PROXY || env.no_proxy || '').split(',').map(entry => entry.trim()).filter(Boolean)
  const host = url.hostname
  const skipped = noProxy.some(entry => entry === '*' || host.endsWith(entry.startsWith('.') ? entry.slice(1) : entry))
  return skipped ? undefined : proxy
}

/**
 * Sends OTLP request bodies to url through an HTTP proxy. The OTel exporter's
 * own transport takes only https.Agent options, so it can't use a proxy.
 */
export function createProxyTransport(url: URL, headers: Record<string, string>, proxy: string): IExporterTransport {
  const agent = new HttpsProxyAgent(proxy)
  return {
    send(data: Uint8Array, timeoutMs: number): Promise<ExportResponse> {
      return new Promise(resolve => {
        const fail = (error: Error) => resolve({error, status: 'failure'})
        const request = https.request(url, {
          agent,
          headers: {...headers, 'Content-Length': data.byteLength},
          method: 'POST',
        }, response => {
          response.resume()
          response.on('error', fail)
          response.on('end', () => {
            const status = response.statusCode ?? 0
            if (status >= 200 && status < 300) resolve({status: 'success'})
            else fail(new Error(`OTLP export failed with HTTP ${status}`))
          })
        })
        request.setTimeout(timeoutMs, () => request.destroy(new Error('Request Timeout')))
        request.on('error', fail)
        request.end(data)
      })
    },
    shutdown() {
      agent.destroy()
    },
  }
}

/**
 * The exporter for the CLI's spans: OTel's own, or one that goes through the
 * user's proxy if they have one for url.
 */
export function createTraceExporter(url: string, headers: Record<string, string>): SpanExporter {
  const target = new URL(url)
  const proxy = proxyFor(target)
  if (!proxy) return new OTLPTraceExporter({compression: undefined, headers, url})

  // Not the proxy URL itself: it can carry a username and password.
  telemetryDebug('Sending OTLP traces through a proxy')
  const transport = createProxyTransport(target, {
    ...headers,
    'Content-Type': 'application/json',
    'User-Agent': 'OTel-OTLP-Exporter-JavaScript',
  }, proxy)
  return new OTLPExporterBase(createOtlpNetworkExportDelegate(getSharedConfigurationDefaults(), JsonTraceSerializer, transport))
}
