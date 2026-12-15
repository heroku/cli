import {HerokuAPIError} from '@heroku-cli/command'
import {HTTP, HTTPError} from '@heroku/http-call'
import {expect} from 'chai'
import nock from 'nock'
import os from 'node:os'

import {isExpectedError} from '../../../src/lib/analytics-telemetry/error-classification.js'
import {CLIError} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {redactHomeDir, scrubCredentials} from '../../../src/lib/analytics-telemetry/telemetry-scrubbing.js'
import {parseWorkerEnvelope} from '../../../src/lib/analytics-telemetry/worker-handoff.js'
import {serializeTelemetryData} from '../../../src/lib/analytics-telemetry/worker-launcher.js'
import {SerializedError} from '../../../src/lib/analytics-telemetry/worker-payload.js'

// Token-shaped fixtures are assembled from fragments so secret scanners do not
// flag this file. None of them is a real credential.
const FAKE_AUTH = ['fake', 'bearer', 'credential', '123'].join('-')
const FAKE_QUERY_TOKEN = ['query', 'secret', 'value'].join('')
const FAKE_PG_PASSWORD = ['hunter', '2', 'password'].join('')

const ALLOWED_KEYS = new Set([
  '_type', 'body', 'cliRunDuration', 'code', 'context', 'http', 'message', 'name', 'oclif', 'stack', 'statusCode',
])

function roundTrip(error: Error): SerializedError {
  return parseWorkerEnvelope(serializeTelemetryData(error)).payload as SerializedError
}

// Mirrors telemetry-worker.ts, which rebuilds the Error from the payload.
function rebuild(payload: SerializedError): CLIError {
  const error = new Error(payload.message) as CLIError
  error.name = payload.name
  error.stack = payload.stack
  Object.assign(error, payload)
  return error
}

// A JWT-shaped string. Once cut, it no longer matches the JWT pattern.
function jwt(length: number): string {
  return `eyJ${'a'.repeat(length)}.eyJ${'b'.repeat(16)}.${'c'.repeat(16)}`
}

// Credential-free filler text of the given length.
function padding(length: number): string {
  return 'word '.repeat(Math.ceil(length / 5)).slice(0, length)
}

describe('telemetry worker payload', function () {
  // A real http-call HTTPError against a nock-intercepted host (no network): the same object graph
  // the CLI sees for an API failure, including the HTTP instance holding the
  // Authorization header and the live request/response pair.
  async function realHttpError(status: number, path = '/apps/x'): Promise<HTTPError> {
    const scope = nock('http://api.example.test')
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
      scope.done()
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
      expect(payload.body).to.deep.equal({id: 'test_error'})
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
      const payload = parseWorkerEnvelope(wire).payload as SerializedError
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

    it('keeps only the API error code from the response body', function () {
      const error = Object.assign(new Error('Couldn\'t find that app.'), {
        body: {
          app: {name: 'secret-app'}, id: 'not_found', message: 'Couldn\'t find that app.', url: 'https://x',
        },
      })
      expect(roundTrip(error).body).to.deep.equal({id: 'not_found'})
    })

    it('drops a body id that is not an API error code', function () {
      for (const id of ['01234567-89ab-cdef-0123-456789abcdef', 'Not Found', 42, `x${'a'.repeat(64)}`]) {
        expect(roundTrip(Object.assign(new Error('x'), {body: {id}})), String(id)).to.not.have.property('body')
      }
    })

    it('replaces the home directory in the message and the stack', function () {
      const error = new Error(`ENOENT: no such file or directory, open '${os.homedir()}/.netrc'`)
      error.stack = `${error.message}\n    at run (file:///Users/jane/.local/share/heroku/client/lib/run.js:1:2)`
      const payload = roundTrip(error)
      expect(payload.message).to.equal('ENOENT: no such file or directory, open \'~/.netrc\'')
      expect(payload.stack).to.include('(file://~/.local/share/heroku/client/lib/run.js:1:2)')
      expect(JSON.stringify(payload)).to.not.include(os.homedir())
      expect(JSON.stringify(payload)).to.not.include('jane')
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

  describe('long error text', function () {
    const MAX = 64 * 1024
    const MARGIN = 16 * 1024

    it('cuts the message to 64 KB and keeps the stack frames', function () {
      const error = new Error(`failed ?token=${FAKE_QUERY_TOKEN} ${padding(1024 * 1024)}`)
      const payload = roundTrip(error)

      expect(payload.message.length).to.be.at.most(MAX + ' [truncated]'.length)
      expect(payload.message).to.match(/^failed \?token=\[SCRUBBED\] word /)
      expect(payload.message.endsWith(' [truncated]')).to.equal(true)
      expect(payload.stack).to.match(/ \[truncated\]\n\s+at /)
      expect(payload.stack!.length).to.be.below(MAX + MARGIN)
      expect(JSON.stringify(payload)).to.not.include(FAKE_QUERY_TOKEN)
    })

    it('scrubs a credential that crosses the 64 KB cut before cutting', function () {
      const text = `${padding(MAX - 50)} ${jwt(200)} ${padding(MAX)}`
      const {message} = roundTrip(new Error(text))

      expect(message).to.not.include('eyJ')
    })

    it('drops a credential cut at the end of the scrubbed window when earlier replacements shorten the text', function () {
      // The first JWT shrinks to [SCRUBBED], moving the cut one at the
      // window's end back inside the first 64 KB.
      const early = jwt(MARGIN + 4096)
      const before = padding(MAX + MARGIN - early.length - 100 - 2)
      const text = `${early} ${before} ${jwt(400)} ${padding(MAX)}`
      const {message} = roundTrip(new Error(text))

      expect(message).to.not.include('eyJ')
      expect(message.startsWith('[SCRUBBED] word ')).to.equal(true)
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

  describe('redactHomeDir', function () {
    it('replaces the current user\'s home directory', function () {
      expect(redactHomeDir(`open ${os.homedir()}/x`)).to.equal('open ~/x')
    })

    it('replaces macOS and Linux homes, including in file URLs', function () {
      expect(redactHomeDir('/Users/jane/x and /home/sam/y')).to.equal('~/x and ~/y')
      expect(redactHomeDir('at file:///Users/jane/a.js:1:2')).to.equal('at file://~/a.js:1:2')
    })

    it('replaces Windows profiles with either slash', function () {
      expect(redactHomeDir(String.raw`at C:\Users\jane\AppData\a.js:1:2`)).to.equal(String.raw`at ~\AppData\a.js:1:2`)
      expect(redactHomeDir('at file:///C:/Users/jane/a.js:1:2')).to.equal('at file:///~/a.js:1:2')
    })

    it('leaves paths outside a home directory alone', function () {
      const text = '/usr/local/lib/node_modules/heroku/a.js /opt/home/x /var/Users/y'
      expect(redactHomeDir(text)).to.equal(text)
    })
  })
})
