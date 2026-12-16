import type {AddressInfo} from 'node:net'

import httpCallProxy from '@heroku/http-call/lib/proxy.js'
import {OTLPTraceExporter} from '@opentelemetry/exporter-trace-otlp-http'
import {expect} from 'chai'
import nock from 'nock'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

import {
  authorizationHeaders,
  createProxyTransport,
  createTraceExporter,
  proxyCertificates,
  proxyFor,
  proxyUrl,
} from '../../../src/lib/analytics-telemetry/otlp-trace-exporter.js'

const BACKBOARD = new URL('https://backboard.heroku.test/otel/v1/traces')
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
      expect(proxyFor(BACKBOARD, {...proxy, NO_PROXY: 'localhost, .heroku.test'})).to.be.undefined
      expect(proxyFor(BACKBOARD, {...proxy, no_proxy: 'backboard.heroku.test'})).to.be.undefined
      expect(proxyFor(BACKBOARD, {...proxy, NO_PROXY: '*'})).to.be.undefined
    })

    it('uses the proxy for hosts NO_PROXY does not match', function () {
      expect(proxyFor(BACKBOARD, {HTTPS_PROXY: 'http://a', NO_PROXY: 'localhost,example.com'})).to.equal('http://a')
    })

    // Spans must go the way the CLI's API requests go, so where http-call
    // sends requests through the proxy, so does proxyFor.
    describe('agrees with http-call', function () {
      const ProxyUtil = httpCallProxy.default
      const saved = ProxyUtil.env

      afterEach(function () {
        ProxyUtil.env = saved
      })

      const noProxies = [
        undefined,
        '',
        'localhost',
        '.heroku.test',
        'heroku.test',
        'backboard.heroku.test',
        'oku.test',
        'localhost, .heroku.test',
        '*',
        ' * ',
        'x.test,*',
        'example.com,',
        'localhost,,example.com',
        'backboard.heroku.test:443',
        '*.heroku.test',
      ]
      for (const noProxy of noProxies) {
        for (const variable of ['NO_PROXY', 'no_proxy']) {
          it(`for ${variable}=${JSON.stringify(noProxy)}`, function () {
            const env = {HTTPS_PROXY: 'http://a', [variable]: noProxy}
            ProxyUtil.env = env
            expect(proxyFor(BACKBOARD, env) !== undefined).to.equal(ProxyUtil.usingProxy(BACKBOARD.hostname))
          })
        }
      }

      it('with only HTTP_PROXY set, or no proxy', function () {
        for (const env of [{HTTP_PROXY: 'http://b'}, {http_proxy: 'http://b'}, {}]) {
          ProxyUtil.env = env
          expect(proxyFor(BACKBOARD, env) !== undefined).to.equal(ProxyUtil.usingProxy(BACKBOARD.hostname))
        }
      })
    })
  })

  describe('proxyUrl', function () {
    it('uses port 8080 when the URL has none, as http-call does', function () {
      expect(proxyUrl('http://proxy.corp').href).to.equal('http://proxy.corp:8080/')
      expect(proxyUrl('http://proxy.corp:80').href).to.equal('http://proxy.corp:8080/')
      expect(proxyUrl('http://proxy.corp:3128').href).to.equal('http://proxy.corp:3128/')
    })

    it('reaches an https:// proxy over plain HTTP, as http-call does', function () {
      expect(proxyUrl('https://proxy.corp:3128').href).to.equal('http://proxy.corp:3128/')
    })

    it('keeps the username and password', function () {
      expect(proxyUrl('http://user:p%40ss@proxy.corp:3128').href).to.equal('http://user:p%40ss@proxy.corp:3128/')
    })

    it('keeps an IPv6 address', function () {
      expect(proxyUrl('http://[::1]:3128').href).to.equal('http://[::1]:3128/')
    })

    it('throws for a URL that is not valid, or has no host, without the URL in the message', function () {
      expect(() => proxyUrl('http://user:secret@[bad')).to.throw(TypeError, 'The proxy URL is not valid')
      expect(() => proxyUrl('10.0.0.1:3128')).to.throw(TypeError, 'The proxy URL is not valid')
      expect(() => proxyUrl('proxy.corp:3128')).to.throw(TypeError, 'The proxy URL has no host')
    })
  })

  describe('proxyCertificates', function () {
    let dir: string

    beforeEach(function () {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-certs-'))
    })

    afterEach(function () {
      fs.rmSync(dir, {force: true, recursive: true})
    })

    it('is empty without SSL_CERT_FILE or SSL_CERT_DIR', function () {
      expect(proxyCertificates({})).to.deep.equal([])
    })

    it('reads SSL_CERT_FILE, then the files in SSL_CERT_DIR', function () {
      const file = path.join(dir, 'file.pem')
      const certs = path.join(dir, 'certs')
      fs.writeFileSync(file, 'file')
      fs.mkdirSync(path.join(certs, 'nested'), {recursive: true})
      fs.writeFileSync(path.join(certs, 'a.pem'), 'a')

      const read = proxyCertificates({SSL_CERT_DIR: certs, SSL_CERT_FILE: file})
      expect(read.map(String)).to.deep.equal(['file', 'a'])
    })
  })

  describe('createTraceExporter', function () {
    let saved: Record<string, string | undefined>
    const VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR']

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

    it('throws for a proxy URL that is not valid, rather than sending around the proxy', function () {
      process.env.HTTPS_PROXY = 'http://user:secret@[bad'
      expect(() => createTraceExporter(BACKBOARD.href, {})).to.throw('The proxy URL is not valid')
    })

    it('throws when SSL_CERT_FILE cannot be read', function () {
      process.env.HTTPS_PROXY = 'http://127.0.0.1:9'
      process.env.SSL_CERT_FILE = path.join(os.tmpdir(), 'no-such-cert.pem')
      expect(() => createTraceExporter(BACKBOARD.href, {})).to.throw(/ENOENT/)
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
