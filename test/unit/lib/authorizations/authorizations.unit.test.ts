import * as Heroku from '@heroku-cli/schema'
import {captureOutput} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import {useFakeTimers} from 'sinon'

import {display, formatExpiry} from '../../../../src/lib/authorizations/authorizations.js'

// Kept out of the tests so the captureOutput callback doesn't count toward max-nested-callbacks.
function displayed(auth: Heroku.OAuthAuthorization) {
  return captureOutput(async () => {
    display(auth)
  })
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

    it('returns undefined when there is no access token', function () {
      expect(formatExpiry()).to.equal(undefined)
    })
  })

  describe('display', function () {
    const authId = 'f6e8d969-129f-42d2-854b-c2eca9d5a42e'
    const authDesc = 'a cool auth'

    context('with an auth', function () {
      const auth: Heroku.OAuthAuthorization = {
        description: authDesc,
        id: authId,
        scope: ['global', 'app'],
      }

      it('prints the styled authorization', async function () {
        const {stdout} = await displayed(auth)

        expect(stdout).to.contain(`ID:          ${authId}\n`)
        expect(stdout).to.contain('Scope:       global,app\n')
        expect(stdout).to.contain(`Description: ${authDesc}\n`)

        expect(stdout).to.contain('Client:      <none>\n')
        expect(stdout).to.not.contain('Redirect URI')

        expect(stdout).to.not.contain('Token')
        expect(stdout).to.not.contain('Expires at')
        expect(stdout).to.not.contain('Updated at')
      })
    })

    context('with an auth access token', function () {
      const auth: Heroku.OAuthAuthorization = {
        access_token: {
          expires_in: 10_000,
          token: '1234abcd-129f-42d2-854b-EfGhIjKlMn12',
        },
        description: authDesc,
        id: authId,
        scope: ['global', 'app'],
        updated_at: '2025-12-28T20:15:00Z',
      }

      it('prints the styled authorization with access token info', async function () {
        const {stdout} = await displayed(auth)

        expect(stdout).to.contain(`ID:          ${authId}\n`)
        expect(stdout).to.contain('Scope:       global,app\n')
        expect(stdout).to.contain('Description: a cool auth\n')

        expect(stdout).to.contain('Client:      <none>\n')
        expect(stdout).to.not.contain('Redirect URI')

        expect(stdout).to.contain(`ID:          ${authId}\n`)
        expect(stdout).to.contain('Updated at:  2025-12-28 20:15 UTC (3 days ago)\n')

        expect(stdout).to.contain('Expires at:  2026-01-01 02:46 UTC (in about 3 hours)\n')
      })
    })

    context('with an access token that does not expire', function () {
      const auth: Heroku.OAuthAuthorization = {
        access_token: {expires_in: null, token: '1234abcd-129f-42d2-854b-EfGhIjKlMn12'},
        description: authDesc,
        id: authId,
        scope: ['global'],
      }

      it('leaves out the expiry', async function () {
        const {stdout} = await displayed(auth)

        expect(stdout).to.contain('Token:')
        expect(stdout).to.not.contain('Expires at')
      })
    })

    context('with a client', function () {
      const client: Heroku.OAuthClient = {
        name: 'a cool client',
        redirect_uri: 'https://myapp.com',
      }

      const auth: Heroku.OAuthAuthorization = {
        client,
        description: authDesc,
        id: authId,
      }

      it('prints the styled authorization with client info', async function () {
        const {stdout} = await displayed(auth)

        expect(stdout).to.contain(`ID:           ${authId}\n`)
        expect(stdout).to.contain(`Description:  ${authDesc}\n`)
        expect(stdout).to.not.contain('Scope')

        expect(stdout).to.contain('Client:       a cool client\n')
        expect(stdout).to.contain('Redirect URI: https://myapp.com\n')

        expect(stdout).to.not.contain('Token')
        expect(stdout).to.not.contain('Expires at')
        expect(stdout).to.not.contain('Updated at')
      })
    })
  })
})
