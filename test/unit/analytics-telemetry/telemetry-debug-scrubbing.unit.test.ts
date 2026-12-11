import {expect} from 'chai'
import debug from 'debug'
import * as sinon from 'sinon'

import finallyHook from '../../../src/hooks/finally/send-otel-and-sentry-errors.js'
import BackboardOtelClient from '../../../src/lib/analytics-telemetry/backboard-otel-client.js'
import SentryClient from '../../../src/lib/analytics-telemetry/sentry-client.js'
import {Telemetry, telemetryDebug} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {describeError} from '../../../src/lib/analytics-telemetry/telemetry-scrubbing.js'

// Assembled from fragments so secret scanners do not flag this file.
const FAKE_QUERY_TOKEN = ['query', 'secret', 'value'].join('')

describe('telemetry debug output', function () {
  let lines: string[]
  let originalLog: typeof telemetryDebug.log
  let originalEnabled: string
  let originalTestEnv: string | undefined

  beforeEach(function () {
    lines = []
    originalLog = telemetryDebug.log
    originalEnabled = debug.disable()
    originalTestEnv = process.env.IS_HEROKU_TEST_ENV
    debug.enable('heroku:analytics')
    telemetryDebug.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(' '))
    }
  })

  afterEach(function () {
    telemetryDebug.log = originalLog
    debug.disable()
    if (originalEnabled) debug.enable(originalEnabled)
    if (originalTestEnv === undefined) {
      delete process.env.IS_HEROKU_TEST_ENV
    } else {
      process.env.IS_HEROKU_TEST_ENV = originalTestEnv
    }
  })

  it('does not print credentials from the Sentry client payload', async function () {
    const error = new Error(`HTTP Error 500 for GET https://api.heroku.com/apps/x?token=${FAKE_QUERY_TOKEN}`)
    await new SentryClient().send(error)

    expect(lines.length).to.be.greaterThan(0)
    expect(lines.join('\n')).to.not.include(FAKE_QUERY_TOKEN)
    expect(lines.join('\n')).to.include('?token=[SCRUBBED]')
  })

  it('prints a caught error with its message, scrubbed', async function () {
    const client = new BackboardOtelClient()
    sinon.stub(client, 'getProcessor').rejects(new Error(`export failed for https://api.heroku.com/x?token=${FAKE_QUERY_TOKEN}`))
    try {
      await client.send({
        _type: 'otel',
        cliRunDuration: 1,
        command: 'apps',
        commandRunDuration: 1,
        exitCode: 0,
        exitState: 'successful',
        isTTY: true,
        isVersionOrHelp: false,
        lifecycleHookCompletion: {
          command_not_found: false, init: true, postrun: true, prerun: true,
        },
        os: 'darwin',
        version: '1.0.0',
      } as Telemetry)
    } finally {
      sinon.restore()
    }

    const line = lines.find(text => text.includes('Error sending telemetry to Honeycomb'))
    expect(line).to.include('export failed for https://api.heroku.com/x?token=[SCRUBBED]')
    expect(line).to.not.include(FAKE_QUERY_TOKEN)
  })

  it('does not print credentials from the finally hook', async function () {
    process.env.IS_HEROKU_TEST_ENV = 'true'
    const error = new Error(`connect failed https://api.heroku.com/x?access_token=${FAKE_QUERY_TOKEN}`)
    await (finallyHook as unknown as (options: {error: Error}) => Promise<void>).call({}, {error})

    expect(lines.join('\n')).to.include('Telemetry disabled')
    expect(lines.join('\n')).to.not.include(FAKE_QUERY_TOKEN)
  })

  it('does not read or scrub the error message in the finally hook when debug output is off', async function () {
    process.env.IS_HEROKU_TEST_ENV = 'true'
    debug.disable()
    let reads = 0
    const error = new Error('x')
    Object.defineProperty(error, 'message', {
      get() {
        reads++
        return 'x'
      },
    })
    await (finallyHook as unknown as (options: {error: Error}) => Promise<void>).call({}, {error})

    expect(reads).to.equal(0)
  })

  describe('describeError', function () {
    it('returns the stack of an Error, scrubbed', function () {
      const error = new Error(`GET https://api.heroku.com/x?token=${FAKE_QUERY_TOKEN}`)
      const text = describeError(error)
      expect(text).to.match(/^Error: GET https:\/\/api\.heroku\.com\/x\?token=\[SCRUBBED\]\n\s+at /)
      expect(text).to.not.include(FAKE_QUERY_TOKEN)
    })

    it('falls back to the name and message when there is no stack', function () {
      const error = new TypeError(`bad ?token=${FAKE_QUERY_TOKEN}`)
      error.stack = undefined
      expect(describeError(error)).to.equal('TypeError: bad ?token=[SCRUBBED]')
    })

    it('never prints other properties of the error', function () {
      const error = Object.assign(new Error('boom'), {http: {headers: {authorization: `Bearer ${FAKE_QUERY_TOKEN}`}}})
      expect(describeError(error)).to.not.include(FAKE_QUERY_TOKEN)
    })

    it('stringifies a non-Error value', function () {
      expect(describeError(`failed ?token=${FAKE_QUERY_TOKEN}`)).to.equal('failed ?token=[SCRUBBED]')
    })
  })
})
