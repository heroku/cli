import type {SpanExporter} from '@opentelemetry/sdk-trace-base'

import {OTLPTraceExporter} from '@opentelemetry/exporter-trace-otlp-http'
import {
  createOtlpNetworkExportDelegate,
  type ExportResponse,
  getSharedConfigurationDefaults,
  type IExporterTransport,
  OTLPExporterBase,
} from '@opentelemetry/otlp-exporter-base'
import {createOtlpHttpExporterMetrics} from '@opentelemetry/otlp-exporter-base/node-http'
import {JsonTraceSerializer, TraceExporterMetricsHelper} from '@opentelemetry/otlp-transformer'
import {HttpsProxyAgent} from 'https-proxy-agent'
import fs from 'node:fs'
import https from 'node:https'
import path from 'node:path'
import tls from 'node:tls'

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
 * The proxy to send a request for url through, chosen the way http-call
 * chooses one for the CLI's API requests, so spans go the same way: HTTPS_PROXY,
 * then HTTP_PROXY, either in lower case. None if NO_PROXY (or no_proxy) is
 * exactly `*`, or if the host ends with one of its comma-separated entries
 * (an empty entry, as in a trailing comma, matches every host). Undefined if
 * there's no proxy for url.
 */
export function proxyFor(url: URL, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy
  if (!proxy) return undefined

  const noProxy = env.NO_PROXY || env.no_proxy
  if (!noProxy) return proxy
  if (noProxy === '*') return undefined

  const host = url.hostname
  const skipped = noProxy.split(',').some(entry => {
    const suffix = entry.trim()
    return host.endsWith(suffix.startsWith('.') ? suffix.slice(1) : suffix)
  })
  return skipped ? undefined : proxy
}

/**
 * Where to reach proxy, the way http-call reaches it for the CLI's API
 * requests: over plain HTTP whatever the scheme, on port 8080 unless the URL
 * has another, with the URL's username and password. Throws if proxy isn't a
 * URL with a host, without the URL in the message (it can carry a password).
 */
export function proxyUrl(proxy: string): URL {
  let parsed: URL
  try {
    parsed = new URL(proxy)
  } catch {
    throw new TypeError('The proxy URL is not valid')
  }

  if (!parsed.hostname) throw new TypeError('The proxy URL has no host')
  const url = new URL('http://proxy.invalid')
  url.hostname = parsed.hostname
  // URL drops a scheme's default port, so http-call also uses 8080 for
  // http://proxy:80. Matching that sends spans wherever API requests go.
  url.port = parsed.port || '8080'
  url.username = parsed.username
  url.password = parsed.password
  return url
}

/**
 * The certificates http-call trusts for requests through a proxy: the file
 * SSL_CERT_FILE names, and the files in SSL_CERT_DIR. They let a proxy that
 * inspects TLS, with its own certificate authority, see the request.
 */
export function proxyCertificates(env: NodeJS.ProcessEnv = process.env): Buffer[] {
  const files = env.SSL_CERT_FILE ? [env.SSL_CERT_FILE] : []
  const dir = env.SSL_CERT_DIR
  if (dir) {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name)
      if (fs.statSync(file).isFile()) files.push(file)
    }
  }

  return files.map(file => fs.readFileSync(file))
}

/**
 * Sends OTLP request bodies to url through an HTTP proxy. The OTel exporter's
 * own transport takes only https.Agent options, so it can't use a proxy.
 * Certificates in ca are trusted as well as Node's own, not instead of them.
 */
export function createProxyTransport(url: URL, headers: Record<string, string>, proxy: string | URL, ca: Buffer[] = []): IExporterTransport {
  const agent = new HttpsProxyAgent(proxy)
  return {
    send(data: Uint8Array, timeoutMs: number): Promise<ExportResponse> {
      return new Promise(resolve => {
        const fail = (error: Error) => resolve({error, status: 'failure'})
        const request = https.request(url, {
          agent,
          ...(ca.length > 0 && {ca: [...tls.rootCertificates, ...ca]}),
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
 * user's proxy if they have one for url. Throws if the proxy URL isn't valid
 * or a certificate can't be read, rather than sending around the proxy.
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
  }, proxyUrl(proxy), proxyCertificates())
  // The same exporter metrics OTLPTraceExporter reports, under the component type it uses
  const metrics = createOtlpHttpExporterMetrics('otlp_http_span_exporter', TraceExporterMetricsHelper, url, undefined)
  return new OTLPExporterBase(createOtlpNetworkExportDelegate(getSharedConfigurationDefaults(), JsonTraceSerializer, metrics, transport))
}
