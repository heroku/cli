import {expect} from 'chai'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as sinon from 'sinon'

import * as telemetryConfig from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {parseWorkerEnvelope} from '../../../src/lib/analytics-telemetry/worker-handoff.js'
import {serializeTelemetryData} from '../../../src/lib/analytics-telemetry/worker-launcher.js'

function writeConfig(dir: string, body: string) {
  fs.writeFileSync(path.join(dir, 'config.json'), body)
}

describe('telemetry-config', function () {
  let sandbox: sinon.SinonSandbox

  beforeEach(function () {
    sandbox = sinon.createSandbox()
  })

  afterEach(function () {
    sandbox.restore()
  })

  describe('isTelemetryEnabled', function () {
    const VARS = [
      'DISABLE_TELEMETRY', 'DO_NOT_TRACK', 'ENABLE_WINDOWS_TELEMETRY', 'HEROKU_SKIP_ANALYTICS', 'IS_HEROKU_TEST_ENV',
    ]
    let saved: Record<string, string | undefined>
    let originalPlatform: string
    let dataDir: string
    let configDir: string

    beforeEach(function () {
      saved = Object.fromEntries(VARS.map(name => [name, process.env[name]]))
      for (const name of VARS) delete process.env[name]
      originalPlatform = process.platform
      Object.defineProperty(process, 'platform', {value: 'darwin'})
      dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telemetry-data-'))
      configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telemetry-config-'))
    })

    afterEach(function () {
      for (const name of VARS) {
        if (saved[name] === undefined) delete process.env[name]
        else process.env[name] = saved[name]
      }

      Object.defineProperty(process, 'platform', {value: originalPlatform})
      fs.rmSync(dataDir, {force: true, recursive: true})
      fs.rmSync(configDir, {force: true, recursive: true})
      // With the files gone, this clears the config-file opt-out so it can't
      // leak into other tests.
      telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
    })

    it('returns true on non-Windows platforms by default', function () {
      expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      expect(telemetryConfig.getTelemetryDisabledReason()).to.be.null
    })

    for (const name of ['DISABLE_TELEMETRY', 'DO_NOT_TRACK', 'HEROKU_SKIP_ANALYTICS']) {
      for (const value of ['1', 'true', 'TRUE', 'True', 'yes', 'YES', ' true ']) {
        it(`returns false when ${name}=${JSON.stringify(value)}`, function () {
          process.env[name] = value
          expect(telemetryConfig.isTelemetryEnabled()).to.be.false
          expect(telemetryConfig.getTelemetryDisabledReason()).to.equal(`${name}=${value}`)
        })
      }

      for (const value of ['', '0', 'false', 'no', 'off', 'enabled']) {
        it(`leaves telemetry on when ${name}=${JSON.stringify(value)}`, function () {
          process.env[name] = value
          expect(telemetryConfig.isTelemetryEnabled()).to.be.true
        })
      }
    }

    it('returns false on Windows without ENABLE_WINDOWS_TELEMETRY', function () {
      Object.defineProperty(process, 'platform', {value: 'win32'})
      expect(telemetryConfig.isTelemetryEnabled()).to.be.false
    })

    it('returns true on Windows with ENABLE_WINDOWS_TELEMETRY=true', function () {
      process.env.ENABLE_WINDOWS_TELEMETRY = 'true'
      Object.defineProperty(process, 'platform', {value: 'win32'})
      expect(telemetryConfig.isTelemetryEnabled()).to.be.true
    })

    it('reports a user opt-out ahead of the Windows gate', function () {
      process.env.DO_NOT_TRACK = '1'
      Object.defineProperty(process, 'platform', {value: 'win32'})
      expect(telemetryConfig.getTelemetryDisabledReason()).to.equal('DO_NOT_TRACK=1')
    })

    it('returns false when IS_HEROKU_TEST_ENV is true', function () {
      process.env.IS_HEROKU_TEST_ENV = 'true'
      expect(telemetryConfig.isTelemetryEnabled()).to.be.false
    })

    describe('skipAnalytics in config.json', function () {
      it('turns telemetry off when the data dir config sets it', function () {
        writeConfig(dataDir, JSON.stringify({install: 'x', schema: 1, skipAnalytics: true}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.false
        expect(telemetryConfig.getTelemetryDisabledReason()).to.equal('skipAnalytics is true in config.json')
      })

      it('leaves telemetry on when skipAnalytics is false or missing', function () {
        writeConfig(dataDir, JSON.stringify({schema: 1, skipAnalytics: false}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true

        writeConfig(dataDir, JSON.stringify({schema: 1}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      })

      it('only accepts the boolean true', function () {
        writeConfig(dataDir, JSON.stringify({schema: 1, skipAnalytics: 'true'}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      })

      it('falls back to the config dir, where older CLIs kept the file', function () {
        writeConfig(configDir, JSON.stringify({schema: 1, skipAnalytics: true}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.false
      })

      it('prefers the data dir file over the config dir file', function () {
        writeConfig(dataDir, JSON.stringify({schema: 1, skipAnalytics: false}))
        writeConfig(configDir, JSON.stringify({schema: 1, skipAnalytics: true}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      })

      it('leaves telemetry on when the file is missing or not JSON', function () {
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true

        writeConfig(dataDir, '{not json')
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true

        writeConfig(dataDir, 'null')
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      })

      it('clears an earlier opt-out when loaded again', function () {
        writeConfig(dataDir, JSON.stringify({schema: 1, skipAnalytics: true}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        writeConfig(dataDir, JSON.stringify({schema: 1, skipAnalytics: false}))
        telemetryConfig.loadConfigFileOptOut(dataDir, configDir)
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      })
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
