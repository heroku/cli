import type {OauthAuthorization} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import AuthorizationsInfo from '../../../../src/commands/authorizations/info.js'
import {clientAuthorization} from '../../../fixtures/authorizations/fixtures.js'
import {expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  oauthAuthorization: {info: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthAuthorization: {info: sinon.stub()},
  }
}

describe('authorizations:info', function () {
  let clock: sinon.SinonFakeTimers
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    clock = sinon.useFakeTimers({now: new Date('2026-01-01T00:00:00Z'), toFake: ['Date']})
  })

  afterEach(function () {
    clock.restore()
    sinon.restore()
  })

  const authorizationID = '4UTHOri24tIoN-iD-3X4mPl3'
  const authorization = {
    access_token: {token: 'secrettoken'},
    description: 'desc',
    id: authorizationID,
    scope: ['global'],
    updated_at: '2025-12-28T20:15:00Z',
  }
  const authorizationWithExpiration = {
    ...authorization,
    access_token: {expires_in: 100_000, token: 'secrettoken'},
  }

  it('shows the authorization', async function () {
    fakePlatform.oauthAuthorization.info.resolves(authorization)

    const {stdout} = await runCommand(AuthorizationsInfo, [authorizationID])

    expect(stdout).to.eq('Client:      <none>\n'
      + 'ID:          4UTHOri24tIoN-iD-3X4mPl3\n'
      + 'Description: desc\n'
      + 'Scope:       global\n'
      + 'Token:       secrettoken\n'
      + 'Updated at:  2025-12-28 20:15 UTC (3 days ago)\n')
    expect(fakePlatform.oauthAuthorization.info.calledOnceWithExactly(authorizationID)).to.equal(true)
  })

  it('shows expires in', async function () {
    fakePlatform.oauthAuthorization.info.resolves(authorizationWithExpiration)

    const {stdout} = await runCommand(AuthorizationsInfo, [authorizationID])

    expect(stdout).to.contain('Expires at:  2026-01-02 03:46 UTC (in 1 day)\n')
  })

  describe('--json', function () {
    it('returns the SDK authorization', async function () {
      fakePlatform.oauthAuthorization.info.resolves(clientAuthorization)

      await expectJsonSnapshot<OauthAuthorization>(this, AuthorizationsInfo, [clientAuthorization.id])
    })
  })
})
