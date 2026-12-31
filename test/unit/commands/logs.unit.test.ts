import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import {
  restore, SinonStub, stub, useFakeTimers,
} from 'sinon'

import Cmd from '../../../src/commands/logs.js'
import {LogDisplayer} from '../../../src/lib/run/log-displayer.js'

describe('logs', function () {
  let logDisplayerStub: SinonStub

  function expectDisplay(expected: Record<string, unknown>) {
    expect(logDisplayerStub.called).to.be.true
    expect(logDisplayerStub.getCall(0).args[0]).to.deep.equal({
      app: 'my-app',
      dyno: undefined,
      lines: 1500,
      source: undefined,
      tail: false,
      type: undefined,
      ...expected,
    })
  }

  beforeEach(async function () {
    // Stub only the display method
    logDisplayerStub = stub(LogDisplayer.prototype, 'display').resolves()
  })

  afterEach(function () {
    restore()
  })

  context('without --num option', function () {
    it('calls logDisplayer function with the default number of lines (100)', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 100,
        source: undefined,
        tail: false,
        type: undefined,
      })
    })
  })

  context('with --num option', function () {
    it('calls logDisplayer function with the specified number of lines', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--num=20',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 20,
        source: undefined,
        tail: false,
        type: undefined,
      })
    })
  })

  context('with --dyno-name option', function () {
    it('calls logDisplayer function with dyno filter set', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--dyno-name=web.2',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: 'web.2',
        lines: 100,
        source: undefined,
        tail: false,
        type: undefined,
      })
    })
  })

  context('with --type option', function () {
    it('calls logDisplayer function with type filter set', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--process-type=web',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 100,
        source: undefined,
        tail: false,
        type: 'web',
      })
    })
  })

  context('with --ps option', function () {
    it('calls logDisplayer function with type filter set', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--ps=web',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 100,
        source: undefined,
        tail: false,
        type: 'web',
      })
    })
  })

  context('with both --dyno-name and --ps options', function () {
    it('shows an error and doesn\'t call logDisplayer function', async function () {
      const {error} = await runCommand(Cmd, [
        '--app=my-app',
        '--dyno-name=web.1',
        '--ps=worker',
      ])
      expect(error?.message).to.include('--dyno-name=web.1 cannot also be provided when using --ps')

      expect(logDisplayerStub.notCalled).to.be.true
    })
  })

  context('with both --dyno-name and --type options', function () {
    it('shows an error and doesn\'t call logDisplayer function', async function () {
      const {error} = await runCommand(Cmd, [
        '--app=my-app',
        '--dyno-name=web.1',
        '--process-type=worker',
      ])
      expect(error?.message).to.include('--dyno-name=web.1 cannot also be provided when using --process-type')

      expect(logDisplayerStub.notCalled).to.be.true
    })
  })

  context('with both --ps and --type options', function () {
    it('shows an error and doesn\'t call logDisplayer function', async function () {
      const {error} = await runCommand(Cmd, [
        '--app=my-app',
        '--ps=web',
        '--process-type=worker',
      ])
      expect(error?.message).to.include('--ps=web cannot also be provided when using --process-type')

      expect(logDisplayerStub.notCalled).to.be.true
    })
  })

  context('with --source option', function () {
    it('calls logDisplayer function with source filter set', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--source=heroku',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 100,
        source: 'heroku',
        tail: false,
        type: undefined,
      })
    })
  })

  context('with --tail flag', function () {
    it('calls logDisplayer function with tail flag set', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--tail',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 100,
        source: undefined,
        tail: true,
        type: undefined,
      })
    })
  })

  context('with --force-colors flag', function () {
    it('accepts the flag with no effect on the logDisplayer call arguments', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--force-colors',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 100,
        source: undefined,
        tail: false,
        type: undefined,
      })
    })
  })

  context('with --no-color flag', function () {
    it('accepts the flag with no effect on the logDisplayer call arguments', async function () {
      await runCommand(Cmd, [
        '--app=my-app',
        '--no-color',
      ])

      expect(logDisplayerStub.called).to.be.true

      // Verify display was called with correct parameters
      const displayCall = logDisplayerStub.getCall(0)
      expect(displayCall.args[0]).to.deep.equal({
        app: 'my-app',
        dyno: undefined,
        lines: 100,
        source: undefined,
        tail: false,
        type: undefined,
      })
    })
  })

  context('with time filters', function () {
    const now = new Date('2024-10-17T22:00:00.000Z')

    it('filters to the past N hours with --hour', async function () {
      const clock = useFakeTimers({now, toFake: ['Date']})
      try {
        await runCommand(Cmd, [
          '--app=my-app',
          '--hour=2',
        ])
        expectDisplay({since: new Date('2024-10-17T20:00:00.000Z')})
      } finally {
        clock.restore()
      }
    })

    it('filters to the past N minutes with --minutes', async function () {
      const clock = useFakeTimers({now, toFake: ['Date']})
      try {
        await runCommand(Cmd, [
          '--app=my-app',
          '--minutes=30',
        ])
        expectDisplay({since: new Date('2024-10-17T21:30:00.000Z')})
      } finally {
        clock.restore()
      }
    })

    it('filters to the past N seconds with --seconds', async function () {
      const clock = useFakeTimers({now, toFake: ['Date']})
      try {
        await runCommand(Cmd, [
          '--app=my-app',
          '--seconds=10',
        ])
        expectDisplay({since: new Date('2024-10-17T21:59:50.000Z')})
      } finally {
        clock.restore()
      }
    })

    it('adds --hour, --minutes, and --seconds into one window', async function () {
      const clock = useFakeTimers({now, toFake: ['Date']})
      try {
        await runCommand(Cmd, [
          '--app=my-app',
          '--hour=1',
          '--minutes=1',
          '--seconds=1',
        ])
        expectDisplay({since: new Date('2024-10-17T20:58:59.000Z')})
      } finally {
        clock.restore()
      }
    })

    it('keeps an explicit --num as the fetch size when a time filter is set', async function () {
      const clock = useFakeTimers({now, toFake: ['Date']})
      try {
        await runCommand(Cmd, [
          '--app=my-app',
          '--hour=1',
          '--num=20',
        ])
        expectDisplay({
          lines: 20,
          since: new Date('2024-10-17T21:00:00.000Z'),
        })
      } finally {
        clock.restore()
      }
    })
  })

  context('with both --force-colors and --no-color flag', function () {
    it('shows an error and doesn\'t call logDisplayer function', async function () {
      const {error} = await runCommand(Cmd, [
        '--app=my-app',
        '--force-colors',
        '--no-color',
      ])
      expect(error?.message).to.include('--force-colors=true cannot also be provided when using --no-color')

      expect(logDisplayerStub.notCalled).to.be.true
    })
  })
})
