import {expect} from 'chai'
import debug from 'debug'

import finallyHook from '../../../src/hooks/finally/send-otel-and-sentry-errors.js'
import SentryClient from '../../../src/lib/analytics-telemetry/sentry-client.js'
import {telemetryDebug} from '../../../src/lib/analytics-telemetry/telemetry-utils.js'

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

  it('does not print credentials from the finally hook', async function () {
    process.env.IS_HEROKU_TEST_ENV = 'true'
    const error = new Error(`connect failed https://api.heroku.com/x?access_token=${FAKE_QUERY_TOKEN}`)
    await (finallyHook as unknown as (options: {error: Error}) => Promise<void>).call({}, {error})

    expect(lines.join('\n')).to.include('Telemetry disabled')
    expect(lines.join('\n')).to.not.include(FAKE_QUERY_TOKEN)
  })
})
