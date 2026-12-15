import {Config} from '@oclif/core'
import {expect} from 'chai'
import childProcess from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import * as sinon from 'sinon'

import hook from '../../../../src/hooks/prerun/collect-and-send-herokulytics.js'
import {CLI_ROOT, herokulyticsConfigFields} from '../../../../src/lib/analytics-telemetry/telemetry-config.js'
import {parseWorkerEnvelope, PAYLOAD_ENV} from '../../../../src/lib/analytics-telemetry/worker-handoff.js'

describe('prerun hook: collect-and-send-herokulytics', function () {
  let config: Config
  let savedEnv: NodeJS.ProcessEnv
  let savedTelemetry: unknown
  let spawn: sinon.SinonStub

  before(async function () {
    config = await Config.load(CLI_ROOT)
  })

  beforeEach(function () {
    savedEnv = {...process.env}
    savedTelemetry = (globalThis as {cliTelemetry?: unknown}).cliTelemetry
    // The test setup turns telemetry off; this test needs it on, and the
    // worker is never really started.
    delete process.env.IS_HEROKU_TEST_ENV
    delete process.env.DO_NOT_TRACK
    process.env.ENABLE_WINDOWS_TELEMETRY = 'true'
    // The hook passes this opt-out on for the worker to honor.
    process.env.HEROKU_SKIP_ANALYTICS = 'YES'
    const child = {on: sinon.stub(), unref: sinon.stub()}
    spawn = sinon.stub(childProcess, 'spawn').returns(child as unknown as ReturnType<typeof childProcess.spawn>)
    syncBuiltinESMExports()
  })

  afterEach(function () {
    sinon.restore()
    syncBuiltinESMExports()
    process.env = savedEnv;
    (globalThis as {cliTelemetry?: unknown}).cliTelemetry = savedTelemetry
  })

  async function runHook(): Promise<void> {
    const Command = {id: 'apps:info', plugin: {name: 'heroku', version: config.version}}
    await hook.call({config} as never, {argv: [], Command, config} as never)
  }

  it('sends the worker the config fields it needs, so the worker does not load the config', async function () {
    await runHook()

    expect(spawn.calledOnce, 'worker started').to.be.true
    const {env} = spawn.firstCall.args[2] as childProcess.SpawnOptions
    const {payload} = parseWorkerEnvelope(env![PAYLOAD_ENV]!)
    expect(payload).to.deep.include({
      _type: 'herokulytics',
      Command: {id: 'apps:info', plugin: {name: 'heroku', version: config.version}},
    })
    expect(payload).to.have.property('config').that.deep.equals(herokulyticsConfigFields(config))
    expect(payload).to.have.nested.property('config.skipAnalyticsEnv', 'YES')
  })

  it('starts no worker when telemetry is off', async function () {
    process.env.DISABLE_TELEMETRY = '1'

    await runHook()

    expect(spawn.called).to.be.false
  })
})
