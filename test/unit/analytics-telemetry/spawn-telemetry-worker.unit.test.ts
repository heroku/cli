import {expect} from 'chai'
import childProcess from 'node:child_process'
import {
  existsSync, fstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import * as sinon from 'sinon'

import {
  loadConfigFileOptOut, setCacheDir, Telemetry, telemetryDebug,
} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {
  MAX_ENV_PAYLOAD_LENGTH, parseWorkerEnvelope, PAYLOAD_DIR_ENV, PAYLOAD_DIR_NAME, PAYLOAD_ENV,
} from '../../../src/lib/analytics-telemetry/worker-handoff.js'
import {MAX_WORKER_LOG_BYTES, spawnTelemetryWorker, WORKER_LOG_FILE} from '../../../src/lib/analytics-telemetry/worker-launcher.js'

const telemetry: Telemetry = {
  _type: 'otel',
  cliRunDuration: 100,
  command: 'apps:info',
  commandRunDuration: 50,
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

describe('spawnTelemetryWorker', function () {
  let sandbox: sinon.SinonSandbox

  function stubSpawn() {
    const child = {on: sandbox.stub(), unref: sandbox.stub()}
    const spawn = sandbox.stub(childProcess, 'spawn').returns(child as unknown as ReturnType<typeof childProcess.spawn>)
    syncBuiltinESMExports()
    return {child, spawn}
  }

  // debug reads DEBUG once, at load; setting `enabled` overrides it and null
  // clears the override.
  function setAnalyticsDebug(enabled: boolean | null) {
    (telemetryDebug as {enabled: boolean | null}).enabled = enabled
  }

  beforeEach(function () {
    sandbox = sinon.createSandbox()
    setAnalyticsDebug(false)
  })

  afterEach(function () {
    sandbox.restore()
    syncBuiltinESMExports()
    setCacheDir(undefined)
    setAnalyticsDebug(null)
  })

  it('hands the envelope to a detached worker in its environment and lets the CLI exit', function () {
    const {child, spawn} = stubSpawn()

    spawnTelemetryWorker(telemetry)

    expect(spawn.calledOnce).to.be.true
    const [command, args, options] = spawn.firstCall.args as unknown as [string, string[], childProcess.SpawnOptions]
    expect(command).to.equal(process.execPath)
    expect(args).to.have.length(1)
    expect(path.basename(args[0])).to.equal('telemetry-worker.js')
    expect(options).to.include({detached: true, windowsHide: true})
    expect(options.stdio).to.deep.equal(['ignore', 'ignore', 'ignore'])
    expect(parseWorkerEnvelope(options.env![PAYLOAD_ENV]!).payload).to.deep.equal(telemetry)
    expect(child.unref.calledOnce).to.be.true
  })

  it('hands a large envelope over in a file in the CLI cache directory, named in the arguments', function () {
    const {spawn} = stubSpawn()
    const cacheDir = mkdtempSync(path.join(os.tmpdir(), 'worker-cache-test-'))
    const large = {...telemetry, command: 'x'.repeat(MAX_ENV_PAYLOAD_LENGTH)}
    try {
      setCacheDir(cacheDir)

      spawnTelemetryWorker(large)

      const [, args, options] = spawn.firstCall.args as unknown as [string, string[], childProcess.SpawnOptions]
      const dir = path.join(cacheDir, PAYLOAD_DIR_NAME)
      expect(args).to.have.length(2)
      expect(path.dirname(args[1])).to.equal(dir)
      expect(options.env).to.not.have.property(PAYLOAD_ENV)
      expect(options.env).to.have.property(PAYLOAD_DIR_ENV, dir)
      expect(parseWorkerEnvelope(readFileSync(args[1], 'utf8')).payload).to.deep.equal(large)
    } finally {
      rmSync(cacheDir, {force: true, recursive: true})
    }
  })

  it('hands a large envelope over in the temp directory when the cache directory is not known', function () {
    const {spawn} = stubSpawn()
    const large = {...telemetry, command: 'x'.repeat(MAX_ENV_PAYLOAD_LENGTH)}

    spawnTelemetryWorker(large)

    const [, args, options] = spawn.firstCall.args as unknown as [string, string[], childProcess.SpawnOptions]
    expect(args).to.have.length(2)
    try {
      expect(path.dirname(args[1])).to.equal(os.tmpdir())
      expect(options.env).to.have.property(PAYLOAD_DIR_ENV, os.tmpdir())
      expect(parseWorkerEnvelope(readFileSync(args[1], 'utf8')).payload).to.deep.equal(large)
    } finally {
      rmSync(args[1], {force: true})
    }
  })

  it('runs the worker path it is given', function () {
    const {spawn} = stubSpawn()

    spawnTelemetryWorker(telemetry, {workerPath: '/tmp/stub-worker.mjs'})

    expect((spawn.firstCall.args[1] as string[])[0]).to.equal('/tmp/stub-worker.mjs')
  })

  it('handles worker errors, so they cannot crash the CLI', function () {
    const {child} = stubSpawn()

    spawnTelemetryWorker(telemetry)

    const workerError = child.on.getCalls().find(call => call.args[0] === 'error')
    expect(workerError, 'child error handler').to.exist
    expect(() => workerError!.args[1](new Error('spawn ENOENT'))).to.not.throw()
  })

  it('removes the payload file when the worker cannot be started', function () {
    const spawn = sandbox.stub(childProcess, 'spawn').throws(new Error('spawn EAGAIN'))
    syncBuiltinESMExports()
    const large = {...telemetry, command: 'x'.repeat(MAX_ENV_PAYLOAD_LENGTH)}

    expect(() => spawnTelemetryWorker(large)).to.not.throw()

    expect(spawn.calledOnce).to.be.true
    expect(existsSync((spawn.firstCall.args[1] as string[])[1])).to.be.false
  })

  it('does not spawn a worker when the payload cannot be serialized', function () {
    const {spawn} = stubSpawn()
    const circular: Record<string, unknown> = {...telemetry}
    circular.self = circular

    expect(() => spawnTelemetryWorker(circular as unknown as Telemetry)).to.not.throw()
    expect(spawn.notCalled).to.be.true
  })

  describe('when the user has opted out', function () {
    let dir: string

    beforeEach(function () {
      dir = mkdtempSync(path.join(os.tmpdir(), 'spawn-opt-out-'))
    })

    afterEach(function () {
      delete process.env.DO_NOT_TRACK
      rmSync(dir, {force: true, recursive: true})
      // With the file gone, this clears the opt-out for later tests.
      loadConfigFileOptOut(dir, dir)
    })

    it('does not spawn a worker when an opt-out variable is set', function () {
      const {spawn} = stubSpawn()
      process.env.DO_NOT_TRACK = '1'
      spawnTelemetryWorker(telemetry)
      expect(spawn.notCalled).to.be.true
    })

    it('does not spawn a worker when config.json sets skipAnalytics', function () {
      const {spawn} = stubSpawn()
      writeFileSync(path.join(dir, 'config.json'), JSON.stringify({schema: 1, skipAnalytics: true}))
      loadConfigFileOptOut(dir, dir)
      // A Ctrl-C error, as bin/run.js's signal handler would send it.
      spawnTelemetryWorker(Object.assign(new Error('Received SIGINT'), {cliRunDuration: 10}))
      expect(spawn.notCalled).to.be.true
    })
  })

  describe('with heroku:analytics debugging on', function () {
    let logDir: string

    beforeEach(function () {
      setAnalyticsDebug(true)
      logDir = path.join(mkdtempSync(path.join(os.tmpdir(), 'worker-log-test-')), 'cache')
    })

    afterEach(function () {
      rmSync(path.dirname(logDir), {force: true, recursive: true})
    })

    it('sends worker output to a log file in the cache directory, never the terminal', function () {
      const {spawn} = stubSpawn()
      setCacheDir(logDir)

      spawnTelemetryWorker(telemetry)

      const {stdio} = spawn.firstCall.args[2] as childProcess.SpawnOptions
      const [stdin, stdout, stderr] = stdio as unknown[]
      expect(stdin).to.equal('ignore')
      expect(stdout).to.be.a('number')
      expect(stderr).to.equal(stdout)
      expect(existsSync(path.join(logDir, WORKER_LOG_FILE))).to.be.true
      // The CLI closes its copy once the worker has one.
      expect(() => fstatSync(stdout as number)).to.throw()
    })

    it('creates the log readable only by the current user', function () {
      if (process.platform === 'win32') this.skip()
      stubSpawn()
      setCacheDir(logDir)

      spawnTelemetryWorker(telemetry)

      expect(statSync(path.join(logDir, WORKER_LOG_FILE)).mode.toString(8).slice(-3)).to.equal('600')
    })

    it('makes an existing log readable only by the current user', function () {
      if (process.platform === 'win32') this.skip()
      stubSpawn()
      setCacheDir(logDir)
      mkdirSync(logDir, {recursive: true})
      const file = path.join(logDir, WORKER_LOG_FILE)
      writeFileSync(file, 'old lines\n', {mode: 0o644})

      spawnTelemetryWorker(telemetry)

      expect(statSync(file).mode.toString(8).slice(-3)).to.equal('600')
      expect(readFileSync(file, 'utf8')).to.equal('old lines\n')
    })

    it('starts the log over once it is larger than the limit', function () {
      stubSpawn()
      setCacheDir(logDir)
      mkdirSync(logDir, {recursive: true})
      const file = path.join(logDir, WORKER_LOG_FILE)

      writeFileSync(file, 'x'.repeat(100))
      spawnTelemetryWorker(telemetry)
      expect(statSync(file).size, 'small log kept').to.equal(100)

      writeFileSync(file, 'x'.repeat(MAX_WORKER_LOG_BYTES + 1))
      spawnTelemetryWorker(telemetry)
      expect(statSync(file).size, 'large log emptied').to.equal(0)
    })

    it('discards worker output when the cache directory is not known', function () {
      const {spawn} = stubSpawn()

      spawnTelemetryWorker(telemetry)

      expect((spawn.firstCall.args[2] as childProcess.SpawnOptions).stdio).to.deep.equal(['ignore', 'ignore', 'ignore'])
    })
  })

  it('discards worker output when heroku:analytics debugging is off, even with a cache directory', function () {
    const {spawn} = stubSpawn()
    const logDir = mkdtempSync(path.join(os.tmpdir(), 'worker-log-test-'))
    try {
      setCacheDir(logDir)

      spawnTelemetryWorker(telemetry)

      expect((spawn.firstCall.args[2] as childProcess.SpawnOptions).stdio).to.deep.equal(['ignore', 'ignore', 'ignore'])
      expect(existsSync(path.join(logDir, WORKER_LOG_FILE))).to.be.false
    } finally {
      rmSync(logDir, {force: true, recursive: true})
    }
  })
})
