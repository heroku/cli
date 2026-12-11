import type {ErrorEvent} from '@sentry/node'

import {expect} from 'chai'

import {buildSentryOptions} from '../../../src/lib/analytics-telemetry/sentry-client.js'

// Token-shaped fixtures are assembled from fragments so secret scanners do not
// flag this file. None of them is a real credential.
const FAKE_JWT_SIGNATURE = 'q'.repeat(30)
const FAKE_JWT = [`eyJ${'a'.repeat(20)}`, `eyJ${'b'.repeat(20)}`, FAKE_JWT_SIGNATURE].join('.')
const FAKE_BEARER = ['abc123', 'def456', 'ghi789'].join('')
const FAKE_PG_PASSWORD = ['hunter', '2', 'password'].join('')
const FAKE_QUERY_TOKEN = ['query', 'secret', 'value'].join('')

function scrub(event: Partial<ErrorEvent>): ErrorEvent {
  const {beforeSend} = buildSentryOptions()
  const result = beforeSend!(event as ErrorEvent, {}) as ErrorEvent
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

  describe('beforeSend scrubbing', function () {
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

    it('keeps the exception type and a non-sensitive message intact', function () {
      const event = scrub(errorEvent('Something ordinary went wrong'))
      expect(event.exception!.values![0].type).to.equal('Error')
      expect(event.message).to.equal('Something ordinary went wrong')
    })
  })
})
