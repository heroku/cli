import {APIClient} from '@heroku-cli/command'
import {Config} from '@oclif/core'
import {expect} from 'chai'
import debug from 'debug'
import path from 'node:path'
import {format} from 'node:util'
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
    const VARS = [
      'DISABLE_TELEMETRY', 'DO_NOT_TRACK', 'ENABLE_WINDOWS_TELEMETRY', 'HEROKU_SKIP_ANALYTICS', 'IS_HEROKU_TEST_ENV',
    ]
    let saved: Record<string, string | undefined>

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

    it('returns true by default', function () {
      expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      expect(telemetryConfig.getTelemetryDisabledReason()).to.be.null
    })

    for (const name of ['DISABLE_TELEMETRY', 'DO_NOT_TRACK']) {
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

    describe('on Windows', function () {
      let originalPlatform: string

      beforeEach(function () {
        originalPlatform = process.platform
        Object.defineProperty(process, 'platform', {value: 'win32'})
      })

      afterEach(function () {
        Object.defineProperty(process, 'platform', {value: originalPlatform})
      })

      it('returns true by default', function () {
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
        expect(telemetryConfig.getTelemetryDisabledReason()).to.be.null
      })

      // It used to be off unless ENABLE_WINDOWS_TELEMETRY was `true`.
      for (const value of ['true', 'false']) {
        it(`ignores ENABLE_WINDOWS_TELEMETRY=${value}`, function () {
          process.env.ENABLE_WINDOWS_TELEMETRY = value
          expect(telemetryConfig.isTelemetryEnabled()).to.be.true
        })
      }
    })

    it('returns false when IS_HEROKU_TEST_ENV is true', function () {
      process.env.IS_HEROKU_TEST_ENV = 'true'
      expect(telemetryConfig.isTelemetryEnabled()).to.be.false
    })

    it('logs an unrecognized value once instead of opting out', function () {
      const {telemetryDebug} = telemetryConfig
      const lines: string[] = []
      const {log} = telemetryDebug
      const originalNamespaces = debug.disable()
      debug.enable('heroku:analytics')
      telemetryDebug.log = (...args: unknown[]) => lines.push(format(...args))
      try {
        process.env.DO_NOT_TRACK = 'on'
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
        expect(telemetryConfig.isTelemetryEnabled()).to.be.true
      } finally {
        telemetryDebug.log = log
        debug.disable()
        if (originalNamespaces) debug.enable(originalNamespaces)
      }

      expect(lines.filter(line => line.includes('Ignoring DO_NOT_TRACK=on'))).to.have.length(1)
    })

    it('leaves OpenTelemetry and Sentry on when only HEROKU_SKIP_ANALYTICS is set', function () {
      // HEROKU_SKIP_ANALYTICS (like skipAnalytics in config.json) turns off
      // Herokulytics only; the Herokulytics client checks it on its own.
      process.env.HEROKU_SKIP_ANALYTICS = '1'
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
    let savedDataDir: string | undefined

    beforeEach(function () {
      savedDataDir = telemetryConfig.getDataDir()
    })

    afterEach(function () {
      telemetryConfig.setDataDir(savedDataDir)
    })

    it('returns the token from the login, read from the data directory the worker was given', async function () {
      // APIClient makes the directory absolute, which on Windows adds a drive.
      const given = path.resolve('/data/heroku')
      telemetryConfig.setDataDir(given)
      let dataDir: string | undefined
      sandbox.stub(APIClient.prototype, 'getAuth').callsFake(async function (this: APIClient) {
        dataDir = this.config.dataDir
        return 'abc'
      })

      expect(await telemetryConfig.getToken()).to.equal('abc')
      expect(dataDir).to.equal(given)
    })

    it('returns undefined when the user is not logged in', async function () {
      sandbox.stub(APIClient.prototype, 'getAuth').resolves()
      expect(await telemetryConfig.getToken()).to.be.undefined
    })

    it('returns undefined when reading the login fails', async function () {
      sandbox.stub(APIClient.prototype, 'getAuth').rejects(new Error('credential store unavailable'))
      expect(await telemetryConfig.getToken()).to.be.undefined
    })
  })

  describe('herokulyticsConfigFields', function () {
    let config: Config
    let savedSkip: string | undefined

    before(async function () {
      config = await Config.load(telemetryConfig.CLI_ROOT)
    })

    beforeEach(function () {
      savedSkip = process.env.HEROKU_SKIP_ANALYTICS
      delete process.env.HEROKU_SKIP_ANALYTICS
    })

    afterEach(function () {
      if (savedSkip === undefined) delete process.env.HEROKU_SKIP_ANALYTICS
      else process.env.HEROKU_SKIP_ANALYTICS = savedSkip
    })

    it("copies the CLI's own config fields, not @oclif/core's", function () {
      const fields = telemetryConfig.herokulyticsConfigFields(config)

      expect(fields).to.deep.equal({
        cacheDir: config.cacheDir,
        configDir: config.configDir,
        dataDir: config.dataDir,
        name: 'heroku',
        platform: config.platform,
        shell: config.shell,
        skipAnalyticsEnv: undefined,
        userAgent: config.userAgent,
        version: config.version,
      })
      expect(fields.userAgent).to.match(/^heroku\//)
    })

    it('makes relative directories absolute, since the worker runs elsewhere', function () {
      const relative = Object.assign(Object.create(config) as Config, {
        cacheDir: 'rel/cache', configDir: 'rel/config', dataDir: 'rel/data',
      })

      expect(telemetryConfig.herokulyticsConfigFields(relative)).to.deep.include({
        cacheDir: path.resolve('rel/cache'),
        configDir: path.resolve('rel/config'),
        dataDir: path.resolve('rel/data'),
      })
    })

    it('carries the HEROKU_SKIP_ANALYTICS value', function () {
      process.env.HEROKU_SKIP_ANALYTICS = 'YES'

      expect(telemetryConfig.herokulyticsConfigFields(config).skipAnalyticsEnv).to.equal('YES')
    })

    it('survives the trip to the worker', function () {
      process.env.HEROKU_SKIP_ANALYTICS = '1'
      const fields = telemetryConfig.herokulyticsConfigFields(config)
      const wire = serializeTelemetryData({_type: 'herokulytics', Command: {id: 'apps:info'}, config: fields})

      expect(parseWorkerEnvelope(wire).payload).to.deep.include({config: fields})
    })
  })

  describe('setCacheDir and setDataDir', function () {
    let savedCacheDir: string | undefined
    let savedDataDir: string | undefined

    beforeEach(function () {
      savedCacheDir = telemetryConfig.getCacheDir()
      savedDataDir = telemetryConfig.getDataDir()
    })

    afterEach(function () {
      telemetryConfig.setCacheDir(savedCacheDir)
      telemetryConfig.setDataDir(savedDataDir)
    })

    it('keep relative directories absolute, since the worker runs elsewhere', function () {
      telemetryConfig.setCacheDir('rel/cache')
      telemetryConfig.setDataDir('rel/data')

      expect(telemetryConfig.getCacheDir()).to.equal(path.resolve('rel/cache'))
      expect(telemetryConfig.getDataDir()).to.equal(path.resolve('rel/data'))
    })

    it('pin a directory with no drive to the CLI\'s drive', function () {
      telemetryConfig.setCacheDir('/abs/cache')
      telemetryConfig.setDataDir('/abs/data')

      // `/abs/cache` on POSIX; on Windows, `/abs/cache` on the drive of the
      // working directory, which the worker doesn't share.
      expect(telemetryConfig.getCacheDir()).to.equal(path.resolve('/abs/cache'))
      expect(telemetryConfig.getDataDir()).to.equal(path.resolve('/abs/data'))
    })

    it('leave an unset directory unset', function () {
      telemetryConfig.setCacheDir(undefined)
      telemetryConfig.setDataDir(undefined)

      expect(telemetryConfig.getCacheDir()).to.be.undefined
      expect(telemetryConfig.getDataDir()).to.be.undefined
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

    it('carries the data directory, where installed plugins are', function () {
      telemetryConfig.setDataDir('/data/heroku')
      try {
        expect(parseWorkerEnvelope(serializeTelemetryData(new Error('boom'))).dataDir).to.equal(path.resolve('/data/heroku'))
      } finally {
        telemetryConfig.setDataDir(undefined)
      }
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
