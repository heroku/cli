import {HerokuAPIError} from '@heroku-cli/command'
import {HTTP, HTTPError} from '@heroku/http-call'
import {expect} from 'chai'
import nock from 'nock'

import {isExpectedError} from '../../../src/lib/analytics-telemetry/error-classification.js'
import {
  CLIError, parseWorkerEnvelope, scrubCredentials, serializeTelemetryData,
} from '../../../src/lib/analytics-telemetry/telemetry-utils.js'

// Token-shaped fixtures are assembled from fragments so secret scanners do not
// flag this file. None of them is a real credential.
const FAKE_AUTH = ['fake', 'bearer', 'credential', '123'].join('-')
const FAKE_QUERY_TOKEN = ['query', 'secret', 'value'].join('')
const FAKE_PG_PASSWORD = ['hunter', '2', 'password'].join('')

const ALLOWED_KEYS = new Set([
  '_type', 'cliRunDuration', 'code', 'context', 'http', 'message', 'name', 'oclif', 'stack', 'statusCode',
])

function roundTrip(error: Error): Record<string, unknown> {
  return parseWorkerEnvelope(serializeTelemetryData(error)).payload as unknown as Record<string, unknown>
}

// Mirrors telemetry-worker.ts, which rebuilds the Error from the payload.
function rebuild(payload: Record<string, unknown>): CLIError {
  const error = new Error(payload.message as string) as CLIError
  error.name = payload.name as string
  error.stack = payload.stack as string
  Object.assign(error, payload)
  return error
}

describe('telemetry worker payload', function () {
  // A real http-call HTTPError against a nock-intercepted host (no network): the same object graph
  // the CLI sees for an API failure, including the HTTP instance holding the
  // Authorization header and the live request/response pair.
  async function realHttpError(status: number, path = '/apps/x'): Promise<HTTPError> {
    nock('http://api.example.test')
      .get(/.*/)
      .reply(status, {id: 'test_error', message: 'something went wrong'})
    const Client = HTTP.create({
      headers: {authorization: `Bearer ${FAKE_AUTH}`},
      host: 'api.example.test',
      protocol: 'http:',
    })
    try {
      await Client.get(path)
    } catch (error) {
      if (error instanceof HTTPError) return error
      throw error
    }

    throw new Error('expected request to fail')
  }

  async function realApiError(status: number): Promise<HerokuAPIError> {
    return new HerokuAPIError(await realHttpError(status))
  }

  describe('a HerokuAPIError from a real HTTP failure', function () {
    it('has the object graph that cannot be JSON-serialized as is', async function () {
      const error = await realApiError(500)
      expect(() => JSON.stringify(error.http)).to.throw(/circular/i)
      expect((error.http as HTTPError).http.options.headers).to.have.property('authorization')
    })

    it('serializes without throwing', async function () {
      const error = await realApiError(500)
      expect(() => serializeTelemetryData(error)).to.not.throw()
    })

    it('contains only the allowlisted fields', async function () {
      const payload = roundTrip(await realApiError(500))
      expect(Object.keys(payload).filter(key => !ALLOWED_KEYS.has(key))).to.deep.equal([])
      expect(payload.http).to.deep.equal({statusCode: 500})
    })

    it('does not carry the Authorization header or request details', async function () {
      const wire = serializeTelemetryData(await realApiError(500))
      expect(wire).to.not.include(FAKE_AUTH)
      expect(wire.toLowerCase()).to.not.include('authorization')
    })

    it('is still classified as expected for 4xx and unexpected for 5xx after the worker rebuilds it', async function () {
      expect(isExpectedError(rebuild(roundTrip(await realApiError(404))))).to.equal(true)
      expect(isExpectedError(rebuild(roundTrip(await realApiError(500))))).to.equal(false)
    })
  })

  describe('a raw HTTPError whose message includes the request URL', function () {
    it('serializes, scrubs the query token from message and stack, and keeps statusCode', async function () {
      const error = await realHttpError(500, `/apps/x?token=${FAKE_QUERY_TOKEN}`)
      expect(error.message).to.include(FAKE_QUERY_TOKEN)

      const wire = serializeTelemetryData(error)
      const payload = parseWorkerEnvelope(wire).payload as unknown as Record<string, unknown>
      expect(wire).to.not.include(FAKE_QUERY_TOKEN)
      expect(wire).to.not.include(FAKE_AUTH)
      expect(payload.message).to.include('/apps/x?token=[SCRUBBED]')
      expect(payload.statusCode).to.equal(500)
      expect(payload.http).to.deep.equal({statusCode: 500})
    })
  })

  describe('any other error', function () {
    it('drops arbitrary enumerable properties', function () {
      const error = Object.assign(new Error('boom'), {
        config: {headers: {Authorization: `Bearer ${FAKE_AUTH}`}},
        context: {isTTY: true, secret: FAKE_AUTH},
      })
      const wire = serializeTelemetryData(error)
      expect(wire).to.not.include(FAKE_AUTH)
      expect(parseWorkerEnvelope(wire).payload).to.deep.include({context: {isTTY: true}})
      expect(Object.keys(parseWorkerEnvelope(wire).payload).filter(key => !ALLOWED_KEYS.has(key))).to.deep.equal([])
    })

    it('keeps everything the classifier and clients read', function () {
      const error = Object.assign(new Error('Run heroku help for a list of available commands.'), {
        cliRunDuration: 42,
        code: 'ECONNRESET',
        oclif: {exit: 127},
        statusCode: 503,
      })
      error.name = 'CustomName'
      const payload = roundTrip(error)
      expect(payload).to.include({
        _type: 'error', cliRunDuration: 42, code: 'ECONNRESET', name: 'CustomName', statusCode: 503,
      })
      expect(payload.oclif).to.deep.equal({exit: 127})
      expect(payload.stack).to.be.a('string')
      expect(isExpectedError(rebuild(payload))).to.equal(true)
    })

    it('keeps falsy values the allowlist reads', function () {
      const error = Object.assign(new Error('Received SIGINT'), {context: {isTTY: false}, oclif: {exit: 0}})
      const payload = roundTrip(error)
      expect(payload.context).to.deep.equal({isTTY: false})
      expect(payload.oclif).to.deep.equal({exit: 0})
    })

    it('still recognizes the other expected-error message checks after scrubbing', function () {
      const error = new Error('Please checkout a branch before running this command')
      expect(isExpectedError(rebuild(roundTrip(error)))).to.equal(true)
      expect(isExpectedError(rebuild(roundTrip(new Error('Received SIGINT'))))).to.equal(true)
    })

    it('scrubs credentials from the message and the stack', function () {
      const error = new Error(`connect failed postgres://admin:${FAKE_PG_PASSWORD}@db.example.com/x Authorization: Bearer ${FAKE_AUTH}`)
      const wire = serializeTelemetryData(error)
      expect(wire).to.not.include(FAKE_PG_PASSWORD)
      expect(wire).to.not.include(FAKE_AUTH)
      expect(wire).to.include('db.example.com')
    })

    it('leaves non-string fields alone', function () {
      const payload = roundTrip(Object.assign(new Error('x'), {cliRunDuration: 1_700_000_000, statusCode: 1_700_000_000}))
      expect(payload.cliRunDuration).to.equal(1_700_000_000)
      expect(payload.statusCode).to.equal(1_700_000_000)
    })
  })

  describe('scrubCredentials', function () {
    it('redacts credentials in strings and leaves ordinary text and non-strings', function () {
      expect(scrubCredentials(`GET /x?access_token=${FAKE_QUERY_TOKEN}`)).to.not.include(FAKE_QUERY_TOKEN)
      expect(scrubCredentials('plain message 1700000000')).to.equal('plain message 1700000000')
      expect(scrubCredentials(null)).to.equal(null)
      expect(scrubCredentials(42)).to.equal(42)
    })
  })
})
