import {expect} from 'chai'
import childProcess from 'node:child_process'
import {syncBuiltinESMExports} from 'node:module'
import * as sinon from 'sinon'

import {Telemetry} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {parseWorkerEnvelope, spawnTelemetryWorker} from '../../../src/lib/analytics-telemetry/worker-launcher.js'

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
    const child = {
      on: sandbox.stub(),
      stdin: {end: sandbox.stub(), on: sandbox.stub(), write: sandbox.stub()},
      unref: sandbox.stub(),
    }
    const spawn = sandbox.stub(childProcess, 'spawn').returns(child as unknown as ReturnType<typeof childProcess.spawn>)
    syncBuiltinESMExports()
    return {child, spawn}
  }

  beforeEach(function () {
    sandbox = sinon.createSandbox()
  })

  afterEach(function () {
    sandbox.restore()
    syncBuiltinESMExports()
  })

  it('writes the serialized envelope to a detached worker and lets the CLI exit', function () {
    const {child, spawn} = stubSpawn()

    spawnTelemetryWorker(telemetry)

    expect(spawn.calledOnce).to.be.true
    expect(spawn.firstCall.args[2]).to.include({detached: true, windowsHide: true})
    expect(child.stdin.write.calledOnce).to.be.true
    expect(parseWorkerEnvelope(child.stdin.write.firstCall.args[0] as string).payload).to.deep.equal(telemetry)
    expect(child.stdin.end.calledAfter(child.stdin.write)).to.be.true
    expect(child.unref.calledOnce).to.be.true
  })

  it('handles worker and stdin errors before writing, so they cannot crash the CLI', function () {
    const {child} = stubSpawn()

    spawnTelemetryWorker(telemetry)

    const workerError = child.on.getCalls().find(call => call.args[0] === 'error')
    const stdinError = child.stdin.on.getCalls().find(call => call.args[0] === 'error')
    expect(workerError, 'child error handler').to.exist
    expect(stdinError, 'stdin error handler').to.exist
    expect(child.stdin.on.calledBefore(child.stdin.write)).to.be.true
    expect(() => workerError!.args[1](new Error('spawn ENOENT'))).to.not.throw()
    expect(() => stdinError!.args[1](Object.assign(new Error('write EPIPE'), {code: 'EPIPE'}))).to.not.throw()
  })

  it('does not spawn a worker when the payload cannot be serialized', function () {
    const {spawn} = stubSpawn()
    const circular: Record<string, unknown> = {...telemetry}
    circular.self = circular

    expect(() => spawnTelemetryWorker(circular as unknown as Telemetry)).to.not.throw()
    expect(spawn.notCalled).to.be.true
  })
})
