import type {AddressInfo} from 'node:net'

import {OTLPTraceExporter} from '@opentelemetry/exporter-trace-otlp-http'
import {expect} from 'chai'
import nock from 'nock'
import http from 'node:http'

import {
  authorizationHeaders,
  createProxyTransport,
  createTraceExporter,
  proxyFor,
} from '../../../src/lib/analytics-telemetry/otlp-trace-exporter.js'

const BACKBOARD = new URL('https://backboard.heroku.com/otel/v1/traces')
const COLLECTOR = new URL('https://collector.test/otel/v1/traces')

describe('otlp-trace-exporter', function () {
  describe('authorizationHeaders', function () {
    it('sends the token as a Bearer token', function () {
      expect(authorizationHeaders('abc')).to.deep.equal({Authorization: 'Bearer abc'})
    })

    it('sends no Authorization header without a token', function () {
      expect(authorizationHeaders()).to.deep.equal({})
      expect(authorizationHeaders('')).to.deep.equal({})
    })
  })

  describe('proxyFor', function () {
    it('is undefined without a proxy', function () {
      expect(proxyFor(BACKBOARD, {})).to.be.undefined
    })

    it('reads HTTPS_PROXY, then https_proxy, HTTP_PROXY and http_proxy', function () {
      expect(proxyFor(BACKBOARD, {HTTP_PROXY: 'http://b', HTTPS_PROXY: 'http://a'})).to.equal('http://a')
      expect(proxyFor(BACKBOARD, {HTTP_PROXY: 'http://b', https_proxy: 'http://a'})).to.equal('http://a')
      expect(proxyFor(BACKBOARD, {HTTP_PROXY: 'http://b'})).to.equal('http://b')
      expect(proxyFor(BACKBOARD, {http_proxy: 'http://b'})).to.equal('http://b')
    })

    it('skips hosts NO_PROXY or no_proxy matches', function () {
      const proxy = {HTTPS_PROXY: 'http://a'}
      expect(proxyFor(BACKBOARD, {...proxy, NO_PROXY: 'localhost, .heroku.com'})).to.be.undefined
      expect(proxyFor(BACKBOARD, {...proxy, no_proxy: 'backboard.heroku.com'})).to.be.undefined
      expect(proxyFor(BACKBOARD, {...proxy, NO_PROXY: '*'})).to.be.undefined
    })

    it('uses the proxy for hosts NO_PROXY does not match, ignoring empty entries', function () {
      expect(proxyFor(BACKBOARD, {HTTPS_PROXY: 'http://a', NO_PROXY: 'localhost,,example.com,'})).to.equal('http://a')
    })
  })

  describe('createTraceExporter', function () {
    let saved: Record<string, string | undefined>
    const VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy']

    beforeEach(function () {
      saved = Object.fromEntries(VARS.map(name => [name, process.env[name]]))
      for (const name of VARS) delete process.env[name]
    })

    afterEach(function () {
      for (const name of VARS) {
        if (saved[name] === undefined) delete process.env[name]
        else process.env[name] = saved[name]
      }
    })

    it("uses OTel's own exporter without a proxy", async function () {
      const exporter = createTraceExporter(BACKBOARD.href, {})
      expect(exporter).to.be.instanceOf(OTLPTraceExporter)
      await exporter.shutdown()
    })

    it('uses the proxy transport with a proxy', async function () {
      process.env.HTTPS_PROXY = 'http://127.0.0.1:9'
      const exporter = createTraceExporter(BACKBOARD.href, {})
      expect(exporter).to.not.be.instanceOf(OTLPTraceExporter)
      await exporter.shutdown()
    })
  })

  describe('createProxyTransport', function () {
    let proxy: http.Server
    let proxyUrl: string
    let connects: {authorization?: string; target?: string}[]

    beforeEach(async function () {
      // nock's interception hangs requests that use a proxy agent, so it's off
      // here. These requests go only to the stub proxy, or to a collector name
      // that never resolves (.test is reserved), so none reach a real one.
      nock.restore()
      connects = []
      // A proxy that refuses every tunnel, so the request never leaves the machine.
      proxy = http.createServer()
      proxy.on('connect', (request, socket) => {
        connects.push({authorization: request.headers.authorization, target: request.url})
        socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      })
      await new Promise<void>(resolve => {
        proxy.listen(0, '127.0.0.1', resolve)
      })
      proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
    })

    afterEach(async function () {
      nock.activate()
      await new Promise(resolve => {
        proxy.close(resolve)
      })
    })

    it('asks the proxy for a tunnel to the collector, without the token', async function () {
      const transport = createProxyTransport(COLLECTOR, {Authorization: 'Bearer abc'}, proxyUrl)
      const result = await transport.send(new TextEncoder().encode('{}'), 5000)
      transport.shutdown()

      expect(connects).to.deep.equal([{authorization: undefined, target: 'collector.test:443'}])
      expect(result.status).to.equal('failure')
    })

    it('reports a failure when the proxy is unreachable', async function () {
      const transport = createProxyTransport(COLLECTOR, {}, 'http://127.0.0.1:9')
      const result = await transport.send(new TextEncoder().encode('{}'), 5000)
      transport.shutdown()

      expect(result.status).to.equal('failure')
    })
  })
})
