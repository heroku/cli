import {OauthAuthorization} from '@heroku/types/3.sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import {useFakeTimers} from 'sinon'

import {format, formatExpiry} from '../../../../src/lib/authorizations/authorizations.js'

function formatted(auth: OauthAuthorization): string {
  return `${ansis.strip(format(auth))}\n`
}

describe('authorizations lib', function () {
  let clock: ReturnType<typeof useFakeTimers>

  beforeEach(function () {
    clock = useFakeTimers({now: new Date('2026-01-01T00:00:00Z'), toFake: ['Date']})
  })

  afterEach(function () {
    clock.restore()
  })

  describe('formatExpiry', function () {
    it('shows the UTC expiry date and how far away it is', function () {
      expect(formatExpiry(604_800)).to.equal('2026-01-08 00:00 UTC (in 7 days)')
    })

    it('shows expired for zero seconds left', function () {
      expect(formatExpiry(0)).to.equal('expired')
    })

    it('shows expired for a negative number of seconds', function () {
      expect(formatExpiry(-259_200)).to.equal('expired')
    })

    it('returns undefined for a token that does not expire', function () {
      expect(formatExpiry(null)).to.equal(undefined)
    })

    it('returns undefined when expiration is undefined', function () {
      expect(formatExpiry()).to.equal(undefined)
    })
  })

  describe('format', function () {
    const authId = 'f6e8d969-129f-42d2-854b-c2eca9d5a42e'
    const authDesc = 'a cool auth'

    context('with an auth', function () {
      const auth = {
        description: authDesc,
        id: authId,
        scope: ['global', 'app'],
      } as OauthAuthorization

      it('formats the styled authorization', function () {
        const output = formatted(auth)

        expect(output).to.contain(`ID:          ${authId}\n`)
        expect(output).to.contain('Scope:       global,app\n')
        expect(output).to.contain(`Description: ${authDesc}\n`)

        expect(output).to.contain('Client:      <none>\n')
        expect(output).to.not.contain('Redirect URI')

        expect(output).to.not.contain('Token')
        expect(output).to.not.contain('Expires at')
        expect(output).to.not.contain('Updated at')
      })
    })

    context('with an auth access token', function () {
      const auth = {
        access_token: {
          expires_in: 10_000,
          token: '1234abcd-129f-42d2-854b-EfGhIjKlMn12',
        },
        description: authDesc,
        id: authId,
        scope: ['global', 'app'],
        updated_at: '2025-12-28T20:15:00Z',
      } as OauthAuthorization

      it('formats the styled authorization with access token info', function () {
        const output = formatted(auth)

        expect(output).to.contain(`ID:          ${authId}\n`)
        expect(output).to.contain('Scope:       global,app\n')
        expect(output).to.contain('Description: a cool auth\n')

        expect(output).to.contain('Client:      <none>\n')
        expect(output).to.not.contain('Redirect URI')

        expect(output).to.contain('Updated at:  2025-12-28 20:15 UTC (3 days ago)\n')
        expect(output).to.contain('Expires at:  2026-01-01 02:46 UTC (in about 3 hours)\n')
      })
    })

    context('with an access token that does not expire', function () {
      const auth = {
        access_token: {expires_in: null, token: '1234abcd-129f-42d2-854b-EfGhIjKlMn12'},
        description: authDesc,
        id: authId,
        scope: ['global'],
      } as OauthAuthorization

      it('leaves out the expiry', function () {
        const output = formatted(auth)

        expect(output).to.contain('Token:')
        expect(output).to.not.contain('Expires at')
      })
    })

    context('with a client', function () {
      const auth = {
        client: {
          name: 'a cool client',
          redirect_uri: 'https://myapp.com',
        },
        description: authDesc,
        id: authId,
      } as OauthAuthorization

      it('formats the styled authorization with client info', function () {
        const output = formatted(auth)

        expect(output).to.contain(`ID:           ${authId}\n`)
        expect(output).to.contain(`Description:  ${authDesc}\n`)
        expect(output).to.not.contain('Scope')

        expect(output).to.contain('Client:       a cool client\n')
        expect(output).to.contain('Redirect URI: https://myapp.com\n')

        expect(output).to.not.contain('Token')
        expect(output).to.not.contain('Expires at')
        expect(output).to.not.contain('Updated at')
      })
    })
  })
})
