import {expect} from 'chai'
import nock from 'nock'
import {setImmediate} from 'node:timers/promises'
import * as sinon from 'sinon'

import BackboardOtelClient from '../../../src/lib/analytics-telemetry/backboard-otel-client.js'
import SentryClient from '../../../src/lib/analytics-telemetry/sentry-client.js'
import {telemetryManager} from '../../../src/lib/analytics-telemetry/telemetry-manager.js'

const isDev = process.env.IS_DEV_ENVIRONMENT === 'true'

// Stub bodies that note name in order: once a tick has passed, or at once.
function recordsWhenDone(order: string[], name: string): () => Promise<void> {
  return async () => {
    await setImmediate()
    order.push(name)
  }
}

function recordsWhenCalled(order: string[], name: string): () => Promise<void> {
  return async () => {
    order.push(name)
  }
}

describe('telemetry-manager', function () {
  let originalTestEnv: string | undefined

  beforeEach(function () {
    // Temporarily enable telemetry for these tests
    originalTestEnv = process.env.IS_HEROKU_TEST_ENV
    delete process.env.IS_HEROKU_TEST_ENV
  })

  afterEach(function () {
    nock.cleanAll()
    // Restore test environment
    if (originalTestEnv !== undefined) {
      process.env.IS_HEROKU_TEST_ENV = originalTestEnv
    }
  })

  describe('setupTelemetry', function () {
    const mockConfig = {
      platform: 'darwin',
      version: '1.2.3',
    } as any

    it('creates telemetry object for regular command', function () {
      const mockOpts = {
        Command: {
          id: 'apps:info',
        },
      }

      const result = telemetryManager.setupTelemetry(mockConfig, mockOpts)

      expect(result.command).to.equal('apps:info')
      expect(result.os).to.equal('darwin')
      expect(result.version).to.equal('1.2.3')
      expect(result.exitCode).to.equal(0)
      expect(result.exitState).to.equal('successful')
      expect(result.isVersionOrHelp).to.be.false
      expect(result.lifecycleHookCompletion.init).to.be.true
      expect(result.lifecycleHookCompletion.prerun).to.be.true
      expect(result.lifecycleHookCompletion.postrun).to.be.false
      expect(result.lifecycleHookCompletion.command_not_found).to.be.false
    })

    it('creates telemetry object for version/help command', function () {
      const mockOpts = {
        id: 'version',
      }

      const result = telemetryManager.setupTelemetry(mockConfig, mockOpts)

      expect(result.command).to.equal('version')
      expect(result.isVersionOrHelp).to.be.true
      expect(result.lifecycleHookCompletion.prerun).to.be.false
    })

    it('includes MCP version when in MCP mode', function () {
      const originalMcpMode = process.env.HEROKU_MCP_MODE
      const originalMcpVersion = process.env.HEROKU_MCP_SERVER_VERSION
      process.env.HEROKU_MCP_MODE = 'true'
      process.env.HEROKU_MCP_SERVER_VERSION = '1.0.0'

      const mockOpts = {
        id: 'version',
      }

      const result = telemetryManager.setupTelemetry(mockConfig, mockOpts)

      expect(result.version).to.equal('1.2.3 (MCP 1.0.0)')

      process.env.HEROKU_MCP_MODE = originalMcpMode
      process.env.HEROKU_MCP_SERVER_VERSION = originalMcpVersion
    })
  })

  describe('reportCmdNotFound', function () {
    it('creates telemetry object for command not found', function () {
      const mockConfig = {
        platform: 'darwin',
        version: '1.2.3',
      } as any

      const result = telemetryManager.reportCmdNotFound(mockConfig)

      expect(result.command).to.equal('invalid_command')
      expect(result.exitState).to.equal('command_not_found')
      expect(result.commandRunDuration).to.equal(0)
      expect(result.lifecycleHookCompletion.command_not_found).to.be.true
      expect(result.lifecycleHookCompletion.prerun).to.be.false
      expect(result.lifecycleHookCompletion.postrun).to.be.false
    })
  })

  describe('sendTelemetry', function () {
    it('sends regular telemetry without throwing', async function () {
      const mockTelemetry = {
        _type: 'otel' as const,
        cliRunDuration: 100,
        command: 'test:command',
        commandRunDuration: 50,
        exitCode: 0,
        exitState: 'successful',
        isTTY: true,
        isVersionOrHelp: false,
        lifecycleHookCompletion: {
          command_not_found: false,
          init: true,
          postrun: true,
          prerun: true,
        },
        os: 'darwin',
        version: '1.0.0',
      }

      // Setup mock HTTP endpoint for Honeycomb
      const honeycombAPI = nock(isDev ? 'https://backboard.staging.herokudev.com' : 'https://backboard.heroku.com')
        .post('/otel/v1/traces')
        .reply(200)

      await telemetryManager.sendTelemetry(mockTelemetry)

      honeycombAPI.done()
    })

    it('sends errors without throwing', async function () {
      const mockError = new Error('Test error')

      // Setup mock HTTP endpoint for Honeycomb
      const honeycombAPI = nock(isDev ? 'https://backboard.staging.herokudev.com' : 'https://backboard.heroku.com')
        .post('/otel/v1/traces')
        .reply(200)

      await telemetryManager.sendTelemetry(mockError)

      honeycombAPI.done()
    })

    it('skips sending when telemetry is disabled', async function () {
      const originalDisableTelemetry = process.env.DISABLE_TELEMETRY
      process.env.DISABLE_TELEMETRY = 'true'

      const mockTelemetry = {
        _type: 'otel' as const,
        cliRunDuration: 100,
        command: 'test:command',
        commandRunDuration: 50,
        exitCode: 0,
        exitState: 'successful',
        isTTY: true,
        isVersionOrHelp: false,
        lifecycleHookCompletion: {
          command_not_found: false,
          init: true,
          postrun: true,
          prerun: true,
        },
        os: 'darwin',
        version: '1.0.0',
      }

      const otelSend = sinon.stub(BackboardOtelClient.prototype, 'send').resolves()
      try {
        await telemetryManager.sendTelemetry(mockTelemetry)
        expect(otelSend.called, 'OpenTelemetry send').to.be.false
      } finally {
        otelSend.restore()
      }

      if (originalDisableTelemetry === undefined) delete process.env.DISABLE_TELEMETRY
      else process.env.DISABLE_TELEMETRY = originalDisableTelemetry
    })

    describe('error routing (Honeycomb vs Sentry)', function () {
      let otelInitialize: sinon.SinonStub
      let otelSend: sinon.SinonStub
      let sentrySend: sinon.SinonStub

      beforeEach(function () {
        // Stub the clients' send() so nothing hits the network and we can assert
        // exactly which destinations each error is routed to.
        otelInitialize = sinon.stub(BackboardOtelClient.prototype, 'initialize').resolves()
        otelSend = sinon.stub(BackboardOtelClient.prototype, 'send').resolves()
        sentrySend = sinon.stub(SentryClient.prototype, 'send').resolves()
      })

      afterEach(function () {
        sinon.restore()
      })

      it("reads the login before Sentry starts, so a credential-store error can't use the CLI's Sentry client", async function () {
        const order: string[] = []
        otelInitialize.callsFake(recordsWhenDone(order, 'OpenTelemetry set up'))
        sentrySend.callsFake(recordsWhenCalled(order, 'Sentry started'))

        await telemetryManager.sendTelemetry(new Error('genuine bug'))

        expect(order).to.deep.equal(['OpenTelemetry set up', 'Sentry started'])
      })

      it('sends genuine errors to both Honeycomb and Sentry', async function () {
        await telemetryManager.sendTelemetry(new Error('genuine bug'))

        expect(otelSend.calledOnce, 'Honeycomb should receive the error').to.be.true
        expect(sentrySend.calledOnce, 'Sentry should receive the error').to.be.true
      })

      it('sends the non-interactive login error to Honeycomb but NOT Sentry (W-22403348)', async function () {
        const error = Object.assign(new Error('Cannot prompt for login in a non-interactive terminal.'), {
          code: 'HEROKU_NONINTERACTIVE_LOGIN',
        })

        await telemetryManager.sendTelemetry(error)

        expect(otelSend.calledOnce, 'Honeycomb should still receive the analytics event').to.be.true
        expect(sentrySend.called, 'Sentry should be skipped for this expected condition').to.be.false
      })

      it('sends SIGINT to Honeycomb but NOT Sentry', async function () {
        await telemetryManager.sendTelemetry(new Error('Received SIGINT'))

        expect(otelSend.calledOnce, 'Honeycomb should still receive the analytics event').to.be.true
        expect(sentrySend.called, 'Sentry should be skipped for user Ctrl+C').to.be.false
      })

      it('sends 4xx client errors to Honeycomb but NOT Sentry', async function () {
        const error = Object.assign(new Error('Not found'), {http: {statusCode: 404}})

        await telemetryManager.sendTelemetry(error)

        expect(otelSend.calledOnce, 'Honeycomb should still receive the analytics event').to.be.true
        expect(sentrySend.called, 'Sentry should be skipped for a 4xx client error').to.be.false
      })

      it('sends command-not-found errors to Honeycomb but NOT Sentry', async function () {
        const error = Object.assign(new Error('foo is not a heroku command.'), {oclif: {exit: 127}})

        await telemetryManager.sendTelemetry(error)

        expect(otelSend.calledOnce, 'Honeycomb should still receive the analytics event').to.be.true
        expect(sentrySend.called, 'Sentry should be skipped for a user typo').to.be.false
      })

      it('sends CI git helper user errors to Honeycomb but NOT Sentry', async function () {
        await telemetryManager.sendTelemetry(new Error('Please checkout a branch before running this command'))

        expect(otelSend.calledOnce, 'Honeycomb should still receive the analytics event').to.be.true
        expect(sentrySend.called, 'Sentry should be skipped for git helper guidance').to.be.false
      })
    })

    describe('on Windows', function () {
      const telemetry = {
        _type: 'otel' as const,
        cliRunDuration: 100,
        command: 'test:command',
        commandRunDuration: 50,
        exitCode: 0,
        exitState: 'successful',
        isTTY: true,
        isVersionOrHelp: false,
        lifecycleHookCompletion: {
          command_not_found: false,
          init: true,
          postrun: true,
          prerun: true,
        },
        os: 'win32',
        version: '1.0.0',
      }
      let originalPlatform: string
      let otelSend: sinon.SinonStub

      beforeEach(function () {
        originalPlatform = process.platform
        Object.defineProperty(process, 'platform', {configurable: true, value: 'win32'})
        otelSend = sinon.stub(BackboardOtelClient.prototype, 'send').resolves()
      })

      afterEach(function () {
        Object.defineProperty(process, 'platform', {configurable: true, value: originalPlatform})
        sinon.restore()
      })

      it('sends telemetry', async function () {
        await telemetryManager.sendTelemetry(telemetry)
        expect(otelSend.calledOnce, 'OpenTelemetry send').to.be.true
      })
    })
  })
})
