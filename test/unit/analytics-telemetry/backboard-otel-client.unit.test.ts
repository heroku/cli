import {expect} from 'chai'
import nock from 'nock'
import * as sinon from 'sinon'

import BackboardOtelClient from '../../../src/lib/analytics-telemetry/backboard-otel-client.js'
import {Telemetry} from '../../../src/lib/analytics-telemetry/telemetry-config.js'

const isDev = process.env.IS_DEV_ENVIRONMENT === 'true'

// Flattens the attribute list of an OTLP span or span event into a key/value object.
function attributesOf(item: {attributes: Array<{key: string; value: Record<string, unknown>}>}): Record<string, unknown> {
  const attributes: Record<string, unknown> = {}
  for (const attribute of item.attributes) {
    attributes[attribute.key] = Object.values(attribute.value)[0]
  }

  return attributes
}

describe('backboard-otel-client', function () {
  let sandbox: sinon.SinonSandbox
  let client: BackboardOtelClient
  let originalTestEnv: string | undefined

  beforeEach(function () {
    sandbox = sinon.createSandbox()
    // Temporarily enable telemetry for these tests
    originalTestEnv = process.env.IS_HEROKU_TEST_ENV
    delete process.env.IS_HEROKU_TEST_ENV
    client = new BackboardOtelClient()
  })

  afterEach(function () {
    sandbox.restore()
    nock.cleanAll()
    // Restore test environment
    if (originalTestEnv !== undefined) {
      process.env.IS_HEROKU_TEST_ENV = originalTestEnv
    }
  })

  describe('send', function () {
    const mockTelemetry: Telemetry = {
      _type: 'otel',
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

    it('sends telemetry data to Honeycomb', async function () {
      const honeycombAPI = nock(isDev ? 'https://backboard.staging.herokudev.com' : 'https://backboard.heroku.com')
        .post('/otel/v1/traces')
        .reply(200)

      await client.send(mockTelemetry)
      honeycombAPI.done()
    })

    it('sends error data to Honeycomb', async function () {
      const mockError = new Error('Test error') as any
      mockError.cliRunDuration = 123

      const honeycombAPI = nock(isDev ? 'https://backboard.staging.herokudev.com' : 'https://backboard.heroku.com')
        .post('/otel/v1/traces')
        .reply(200)

      await client.send(mockError)
      honeycombAPI.done()
    })

    describe('exported error spans', function () {
      const fakeToken = ['query', 'secret', 'value'].join('')

      // Collects every attribute of every span event and the span status from
      // the OTLP request body that reaches the (nock-intercepted) exporter.
      async function exportedError(error: Error): Promise<{eventAttributes: Record<string, unknown>; spanAttributes: Record<string, unknown>; statusMessage?: string}> {
        let body: any
        const honeycombAPI = nock(isDev ? 'https://backboard.staging.herokudev.com' : 'https://backboard.heroku.com')
          .post('/otel/v1/traces', requestBody => {
            body = requestBody
            return true
          })
          .reply(200)

        await client.send(error)
        honeycombAPI.done()

        const span = body.resourceSpans[0].scopeSpans[0].spans[0]
        return {eventAttributes: attributesOf(span.events[0]), spanAttributes: attributesOf(span), statusMessage: span.status?.message}
      }

      it('scrubs credentials from the exception message, stack and status message', async function () {
        const error = new Error(`HTTP Error 500 for GET https://api.heroku.com/apps/x?token=${fakeToken}`)
        const {eventAttributes, statusMessage} = await exportedError(error)

        expect(JSON.stringify(eventAttributes)).to.not.include(fakeToken)
        expect(statusMessage).to.not.include(fakeToken)
        expect(eventAttributes['exception.message']).to.include('?token=[SCRUBBED]')
        expect(statusMessage).to.include('?token=[SCRUBBED]')
        expect(eventAttributes['exception.stacktrace']).to.include('?token=[SCRUBBED]')
      })

      it('scrubs credentials that appear only in the stack', async function () {
        const error = new Error('request failed')
        error.stack = `Error: request failed\n    at fetch (https://api.heroku.com/apps/x?token=${fakeToken})`
        const {eventAttributes} = await exportedError(error)

        expect(eventAttributes['exception.stacktrace']).to.not.include(fakeToken)
        expect(eventAttributes['exception.stacktrace']).to.include('?token=[SCRUBBED]')
      })

      it('records whether a SIGINT error came from an interactive terminal', async function () {
        const error = Object.assign(new Error('Received SIGINT'), {context: {isTTY: false}})
        const {spanAttributes} = await exportedError(error)
        expect(spanAttributes['heroku_client.is_tty']).to.equal(false)
      })

      it('leaves is_tty, status_code and api_error_id unset for errors that do not carry them', async function () {
        const {spanAttributes} = await exportedError(new Error('x'))
        expect(spanAttributes).to.not.have.property('heroku_client.is_tty')
        expect(spanAttributes).to.not.have.property('heroku_client.status_code')
        expect(spanAttributes).to.not.have.property('heroku_client.api_error_id')
      })

      it('records the status code and API error code of an API failure', async function () {
        const error = Object.assign(new Error('Couldn\'t find that app.'), {body: {id: 'not_found'}, http: {statusCode: 404}})
        const {spanAttributes} = await exportedError(error)
        expect(spanAttributes['heroku_client.status_code']).to.equal(404)
        expect(spanAttributes['heroku_client.api_error_id']).to.equal('not_found')
      })

      it('replaces the home directory in the exception message and stack', async function () {
        const error = new Error('EACCES: open /Users/jane/.netrc')
        error.stack = `${error.message}\n    at run (/home/jane/.local/share/heroku/run.js:1:2)`
        const {eventAttributes, statusMessage} = await exportedError(error)
        expect(eventAttributes['exception.message']).to.equal('EACCES: open ~/.netrc')
        expect(eventAttributes['exception.stacktrace']).to.include('(~/.local/share/heroku/run.js:1:2)')
        expect(statusMessage).to.equal('EACCES: open ~/.netrc')
      })

      it('keeps the error code as the exception type so it does not collapse to Error', async function () {
        const error = Object.assign(new Error('socket hang up'), {code: 'ECONNRESET'})
        const {eventAttributes} = await exportedError(error)
        expect(eventAttributes['exception.type']).to.equal('ECONNRESET')
      })

      it('uses the error name as the exception type when there is no code', async function () {
        const error = new TypeError('bad input')
        const {eventAttributes} = await exportedError(error)
        expect(eventAttributes['exception.type']).to.equal('TypeError')
      })

      it('does not export other properties of the error', async function () {
        const error = Object.assign(new Error('x'), {config: {headers: {Authorization: `Bearer ${fakeToken}`}}})
        const {eventAttributes} = await exportedError(error)
        expect(JSON.stringify(eventAttributes)).to.not.include(fakeToken)
      })
    })

    describe('exported telemetry spans', function () {
      async function exportedSpanAttributes(telemetry: Telemetry): Promise<Record<string, unknown>> {
        let body: any
        const honeycombAPI = nock(isDev ? 'https://backboard.staging.herokudev.com' : 'https://backboard.heroku.com')
          .post('/otel/v1/traces', requestBody => {
            body = requestBody
            return true
          })
          .reply(200)

        await client.send(telemetry)
        honeycombAPI.done()
        return attributesOf(body.resourceSpans[0].scopeSpans[0].spans[0])
      }

      it('records is_tty true for an interactive terminal', async function () {
        const attributes = await exportedSpanAttributes({...mockTelemetry, isTTY: true})
        expect(attributes['heroku_client.is_tty']).to.equal(true)
      })

      it('records is_tty false when stdin is not a terminal', async function () {
        // process.stdin.isTTY is undefined, not false, when stdin is piped.
        const attributes = await exportedSpanAttributes({...mockTelemetry, isTTY: undefined})
        expect(attributes['heroku_client.is_tty']).to.equal(false)
      })
    })

    it('handles errors gracefully', async function () {
      const honeycombAPI = nock(isDev ? 'https://backboard.staging.herokudev.com' : 'https://backboard.heroku.com')
        .post('/otel/v1/traces')
        .replyWithError('Network error')

      // Should not throw
      await client.send(mockTelemetry)
    })
  })

  describe('when setup fails', function () {
    let savedProxy: string | undefined

    beforeEach(function () {
      savedProxy = process.env.HTTPS_PROXY
      process.env.HTTPS_PROXY = 'http://user:secret@[bad'
      process.env.IS_HEROKU_TEST_ENV = 'true'
    })

    afterEach(function () {
      if (savedProxy === undefined) delete process.env.HTTPS_PROXY
      else process.env.HTTPS_PROXY = savedProxy
    })

    it('sends nothing, and neither initialize nor send rejects, for a proxy URL that is not valid', async function () {
      // A fresh copy of the module: its setup runs once per process, and the
      // tests above have already run it.
      const {default: FreshClient} = await import(`../../../src/lib/analytics-telemetry/backboard-otel-client.js?setup-fails=${Date.now()}`)
      const fresh = new FreshClient()

      await fresh.initialize()
      await fresh.send({_type: 'otel', command: 'test:command'} as Telemetry)
      expect(await fresh.getProcessor()).to.be.undefined
    })
  })

  describe('getProcessor', function () {
    it('returns a BatchSpanProcessor', async function () {
      const processor = await client.getProcessor()
      expect(processor).to.exist
      expect(processor).to.have.property('forceFlush')
    })

    it('returns the same processor on multiple calls', async function () {
      const processor1 = await client.getProcessor()
      const processor2 = await client.getProcessor()
      expect(processor1).to.equal(processor2)
    })
  })
})
