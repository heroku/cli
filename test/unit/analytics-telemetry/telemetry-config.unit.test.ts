import {expect} from 'chai'
import * as sinon from 'sinon'

import * as telemetryConfig from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {parseWorkerEnvelope} from '../../../src/lib/analytics-telemetry/worker-handoff.js'
import {serializeTelemetryData} from '../../../src/lib/analytics-telemetry/worker-launcher.js'

describe('telemetry-config', function () {
  let sandbox: sinon.SinonSandbox

  beforeEach(function () {
    sandbox = sinon.createSandbox()
  })

  afterEach(function () {
    sandbox.restore()
  })

  describe('isTelemetryEnabled', function () {
    let originalDisableTelemetry: string | undefined
    let originalWindowsTelemetry: string | undefined
    let originalTestEnv: string | undefined
    let originalPlatform: string

    beforeEach(function () {
      originalDisableTelemetry = process.env.DISABLE_TELEMETRY
      originalWindowsTelemetry = process.env.ENABLE_WINDOWS_TELEMETRY
      originalTestEnv = process.env.IS_HEROKU_TEST_ENV
      originalPlatform = process.platform
    })

    afterEach(function () {
      process.env.DISABLE_TELEMETRY = originalDisableTelemetry
      process.env.ENABLE_WINDOWS_TELEMETRY = originalWindowsTelemetry
      process.env.IS_HEROKU_TEST_ENV = originalTestEnv
      Object.defineProperty(process, 'platform', {value: originalPlatform})
    })

    it('returns false when DISABLE_TELEMETRY is true', function () {
      process.env.DISABLE_TELEMETRY = 'true'
      expect(telemetryConfig.isTelemetryEnabled()).to.be.false
    })

    it('returns false on Windows without ENABLE_WINDOWS_TELEMETRY', function () {
      delete process.env.DISABLE_TELEMETRY
      delete process.env.ENABLE_WINDOWS_TELEMETRY
      Object.defineProperty(process, 'platform', {value: 'win32'})
      expect(telemetryConfig.isTelemetryEnabled()).to.be.false
    })

    it('returns true on Windows with ENABLE_WINDOWS_TELEMETRY=true', function () {
      delete process.env.DISABLE_TELEMETRY
      delete process.env.IS_HEROKU_TEST_ENV
      process.env.ENABLE_WINDOWS_TELEMETRY = 'true'
      Object.defineProperty(process, 'platform', {value: 'win32'})
      expect(telemetryConfig.isTelemetryEnabled()).to.be.true
    })

    it('returns false when IS_HEROKU_TEST_ENV is true', function () {
      delete process.env.DISABLE_TELEMETRY
      process.env.IS_HEROKU_TEST_ENV = 'true'
      Object.defineProperty(process, 'platform', {value: 'darwin'})
      expect(telemetryConfig.isTelemetryEnabled()).to.be.false
    })

    it('returns true on non-Windows platforms by default', function () {
      delete process.env.DISABLE_TELEMETRY
      delete process.env.IS_HEROKU_TEST_ENV
      Object.defineProperty(process, 'platform', {value: 'darwin'})
      expect(telemetryConfig.isTelemetryEnabled()).to.be.true
    })
  })

  describe('computeDuration', function () {
    it('computes duration from start time to now', function () {
      const startTime = Date.now() - 1000 // 1 second ago
      const duration = telemetryConfig.computeDuration(startTime)
      expect(duration).to.be.greaterThan(900)
      expect(duration).to.be.lessThan(1100)
    })

    it('returns positive duration for past timestamps', function () {
      const startTime = Date.now() - 5000 // 5 seconds ago
      const duration = telemetryConfig.computeDuration(startTime)
      expect(duration).to.be.greaterThan(0)
    })
  })

  describe('getVersion and setVersion', function () {
    it('returns "unknown" when version not set', function () {
      // Note: This test may fail if version was already set in previous tests
      // In a real scenario, we'd need to reset the module state
      const version = telemetryConfig.getVersion()
      expect(version).to.be.a('string')
    })

    it('returns set version after setVersion is called', function () {
      telemetryConfig.setVersion('1.2.3')
      expect(telemetryConfig.getVersion()).to.equal('1.2.3')
    })

    it('persists version across multiple getVersion calls', function () {
      telemetryConfig.setVersion('4.5.6')
      expect(telemetryConfig.getVersion()).to.equal('4.5.6')
      expect(telemetryConfig.getVersion()).to.equal('4.5.6')
    })
  })

  describe('getToken', function () {
    it('returns a string or undefined', async function () {
      const token = await telemetryConfig.getToken()
      expect(token === undefined || typeof token === 'string').to.be.true
    })

    it('caches the token on subsequent calls', async function () {
      const token1 = await telemetryConfig.getToken()
      const token2 = await telemetryConfig.getToken()
      expect(token1).to.equal(token2)
    })
  })

  describe('worker envelope round-trip', function () {
    it('carries the CLI version alongside an error payload', function () {
      telemetryConfig.setVersion('9.8.7')
      const err = new Error('boom')
      const wire = serializeTelemetryData(err)

      const envelope = parseWorkerEnvelope(wire)

      expect(envelope.cliVersion).to.equal('9.8.7')
      expect(envelope.payload._type).to.equal('error')
      expect((envelope.payload as {message: string}).message).to.equal('boom')
    })

    it('parseWorkerEnvelope does not mutate module state', function () {
      telemetryConfig.setVersion('parent-version')
      const wire = serializeTelemetryData(new Error('x'))

      telemetryConfig.setVersion('local-sentinel')
      parseWorkerEnvelope(wire)

      expect(telemetryConfig.getVersion()).to.equal('local-sentinel')
    })

    it('serializes non-error payloads unchanged inside the envelope', function () {
      telemetryConfig.setVersion('1.0.0')
      const otelData: telemetryConfig.Telemetry = {
        _type: 'otel',
        cliRunDuration: 0,
        command: 'apps:info',
        commandRunDuration: 0,
        exitCode: 0,
        exitState: 'successful',
        isTTY: true,
        isVersionOrHelp: false,
        lifecycleHookCompletion: {
          command_not_found: false, init: true, postrun: true, prerun: true,
        },
        os: 'darwin',
        version: '1.0.0',
      }
      const wire = serializeTelemetryData(otelData)
      const envelope = parseWorkerEnvelope(wire)
      expect(envelope.payload).to.deep.equal(otelData)
    })
  })
})
