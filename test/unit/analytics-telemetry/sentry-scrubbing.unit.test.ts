import type {ErrorEvent, EventHint} from '@sentry/node'

import {expect} from 'chai'
import sinon from 'sinon'

import {buildSentryOptions} from '../../../src/lib/analytics-telemetry/sentry-client.js'
import {onMachine, saveMachine} from '../../helpers/fake-machine.js'

// Token-shaped fixtures are assembled from fragments so secret scanners do not
// flag this file. None of them is a real credential.
const FAKE_JWT_SIGNATURE = 'q'.repeat(30)
const FAKE_JWT = [`eyJ${'a'.repeat(20)}`, `eyJ${'b'.repeat(20)}`, FAKE_JWT_SIGNATURE].join('.')
const FAKE_BEARER = ['abc123', 'def456', 'ghi789'].join('')
const FAKE_PG_PASSWORD = ['hunter', '2', 'password'].join('')
const FAKE_QUERY_TOKEN = ['query', 'secret', 'value'].join('')

function scrub(event: Partial<ErrorEvent>, hint: EventHint = {}): ErrorEvent {
  const {beforeSend} = buildSentryOptions()
  const result = beforeSend!(event as ErrorEvent, hint) as ErrorEvent
  return result
}

function errorEvent(message: string, extra: Partial<ErrorEvent> = {}): ErrorEvent {
  return {
    exception: {values: [{type: 'Error', value: message}]},
    message,
    ...extra,
  } as ErrorEvent
}

describe('sentry options', function () {
  it('disables breadcrumb collection', function () {
    expect(buildSentryOptions().maxBreadcrumbs).to.equal(0)
  })

  it('keeps OpenTelemetry setup skipped because the CLI has its own provider', function () {
    expect(buildSentryOptions().skipOpenTelemetrySetup).to.equal(true)
  })

  it('does not collect the hostname', function () {
    expect(buildSentryOptions().includeServerName).to.equal(false)
  })

  describe('beforeSend scrubbing', function () {
    let restoreMachine: () => void

    beforeEach(function () {
      restoreMachine = saveMachine()
      onMachine()
    })

    afterEach(function () {
      restoreMachine()
    })

    it('redacts a ?token= query parameter in a URL', function () {
      const message = `HTTP Error 500 for GET https://api.heroku.com/apps/x?token=${FAKE_QUERY_TOKEN}&other=1`
      const event = scrub(errorEvent(message))
      expect(JSON.stringify(event)).to.not.include(FAKE_QUERY_TOKEN)
      expect(event.message).to.include('?token=[SCRUBBED]')
      expect(event.exception!.values![0].value).to.include('?token=[SCRUBBED]')
    })

    it('redacts a password in a connection string', function () {
      const message = `connect failed: postgres://admin:${FAKE_PG_PASSWORD}@ec2-1-2-3-4.compute-1.amazonaws.com:5432/db`
      const event = scrub(errorEvent(message))
      expect(JSON.stringify(event)).to.not.include(FAKE_PG_PASSWORD)
      expect(event.message).to.include('ec2-1-2-3-4.compute-1.amazonaws.com')
    })

    it('redacts an Authorization: Bearer credential in free text', function () {
      const event = scrub(errorEvent(`request failed with Authorization: Bearer ${FAKE_BEARER}`))
      expect(JSON.stringify(event)).to.not.include(FAKE_BEARER)
    })

    it('redacts a JWT in an exception value', function () {
      const event = scrub(errorEvent(`bad session ${FAKE_JWT}`))
      expect(JSON.stringify(event)).to.not.include(FAKE_JWT)
      expect(JSON.stringify(event)).to.not.include(FAKE_JWT_SIGNATURE)
    })

    it('redacts values under sensitive field names', function () {
      const event = scrub(errorEvent('x', {request: {headers: {authorization: `Bearer ${FAKE_BEARER}`}}}))
      expect(JSON.stringify(event)).to.not.include(FAKE_BEARER)
    })

    it('redacts an email address', function () {
      const event = scrub(errorEvent('no access for jane.doe@example.com'))
      expect(JSON.stringify(event)).to.not.include('jane.doe@example.com')
    })

    it('does not blank a 10-digit timestamp', function () {
      const event = scrub(errorEvent('token expired at 1700000000 and again 1700000000123'))
      expect(event.message).to.include('1700000000')
    })

    it('keeps the command, plugin and version tags and the release', function () {
      const event = scrub(errorEvent('x', {
        release: '11.15.0',
        tags: {command: 'apps:info', plugin: '@heroku-cli/plugin-apps', version: '11.15.0'},
      }))
      expect(event.tags).to.deep.equal({command: 'apps:info', plugin: '@heroku-cli/plugin-apps', version: '11.15.0'})
      expect(event.release).to.equal('11.15.0')
    })

    it('removes the hostname the SDK adds as server_name', function () {
      const event = scrub(errorEvent('x', {server_name: 'janes-laptop.local'}))
      expect(event).to.not.have.property('server_name')
      expect(JSON.stringify(event)).to.not.include('janes-laptop')
    })

    it('replaces the home directory in stack frames and messages', function () {
      const path = '/Users/jane/.local/share/heroku/client/lib/run.js'
      const event = scrub({
        exception: {
          values: [{
            stacktrace: {frames: [{abs_path: path, filename: path, module: 'run'}]},
            type: 'Error',
            value: 'EACCES: permission denied, open \'/home/jane/.netrc\'',
          }],
        },
        message: String.raw`open C:\Users\jane\_netrc failed`,
      } as Partial<ErrorEvent>)
      const frame = event.exception!.values![0].stacktrace!.frames![0]
      expect(frame.filename).to.equal('~/.local/share/heroku/client/lib/run.js')
      expect(frame.abs_path).to.equal('~/.local/share/heroku/client/lib/run.js')
      expect(event.exception!.values![0].value).to.equal('EACCES: permission denied, open \'~/.netrc\'')
      expect(event.message).to.equal(String.raw`open ~\_netrc failed`)
      expect(JSON.stringify(event)).to.not.include('jane')
    })

    it('replaces a Windows profile with a space in its name and other Windows paths', function () {
      const path = String.raw`C:\Users\jane doe\AppData\Local\heroku\client\lib\run.js`
      const event = scrub({
        exception: {
          values: [{
            stacktrace: {frames: [{abs_path: path, filename: path}]},
            type: 'Error',
            value: String.raw`ENOENT: no such file or directory, open '\\fileserver\home\jane\_netrc'`,
          }],
        },
        message: String.raw`open \\wsl$\Ubuntu\home\jane\.netrc failed`,
      } as Partial<ErrorEvent>)
      const frame = event.exception!.values![0].stacktrace!.frames![0]
      expect(frame.abs_path).to.equal(String.raw`~\AppData\Local\heroku\client\lib\run.js`)
      expect(event.exception!.values![0].value).to.equal(String.raw`ENOENT: no such file or directory, open '<unc>'`)
      expect(event.message).to.equal(String.raw`open ~\.netrc failed`)
      expect(JSON.stringify(event)).to.not.match(/jane|fileserver/)
    })

    it('scrubs an email address in the domain the user belongs to', function () {
      sinon.restore()
      onMachine({env: {USERDOMAIN: 'CONTOSO'}, platform: 'win32'})
      const event = scrub(errorEvent('Permission denied for jane.doe@contoso.com'))
      expect(JSON.stringify(event)).to.not.include('jane.doe')
    })

    it('tags an API failure with its status code and API error code', function () {
      const error = Object.assign(new Error('Couldn\'t find that app.'), {body: {id: 'not_found'}, http: {statusCode: 404}})
      const event = scrub(errorEvent('x', {tags: {command: 'apps:info'}}), {originalException: error})
      expect(event.tags).to.deep.equal({api_error_id: 'not_found', command: 'apps:info', status_code: 404})
    })

    it('takes the status code from statusCode when there is no http object', function () {
      const event = scrub(errorEvent('x'), {originalException: Object.assign(new Error('x'), {statusCode: 503})})
      expect(event.tags).to.deep.equal({status_code: 503})
    })

    it('adds no tags for an error without an HTTP status or API error code', function () {
      expect(scrub(errorEvent('x'), {originalException: new Error('x')})).to.not.have.property('tags')
      expect(scrub(errorEvent('x'), {originalException: 'a string'})).to.not.have.property('tags')
    })

    it('keeps the exception type and a non-sensitive message intact', function () {
      const event = scrub(errorEvent('Something ordinary went wrong'))
      expect(event.exception!.values![0].type).to.equal('Error')
      expect(event.message).to.equal('Something ordinary went wrong')
    })
  })
})
