import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import {useFakeTimers} from 'sinon'

import AuthorizationsInfo from '../../../../src/commands/authorizations/info.js'

describe('authorizations:info', function () {
  let api: nock.Scope
  let clock: ReturnType<typeof useFakeTimers>

  beforeEach(function () {
    api = nock('https://api.heroku.com')
    clock = useFakeTimers({now: new Date('2026-01-01T00:00:00Z'), toFake: ['Date']})
  })

  afterEach(function () {
    clock.restore()
    api.done()
    nock.cleanAll()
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
    api
      .get(`/oauth/authorizations/${authorizationID}`)
      .reply(200, authorization)

    const {stdout} = await runCommand(AuthorizationsInfo, [authorizationID])

    expect(stdout).to.eq('Client:      <none>\n'
      + 'ID:          4UTHOri24tIoN-iD-3X4mPl3\n'
      + 'Description: desc\n'
      + 'Scope:       global\n'
      + 'Token:       secrettoken\n'
      + 'Updated at:  2025-12-28 20:15 UTC (3 days ago)\n')
  })

  it('shows expires in', async function () {
    api
      .get(`/oauth/authorizations/${authorizationID}`)
      .reply(200, authorizationWithExpiration)

    const {stdout} = await runCommand(AuthorizationsInfo, [authorizationID])

    expect(stdout).to.contain('Expires at:  2026-01-02 03:46 UTC (in 1 day)\n')
  })

  describe('with json flag', function () {
    it('shows the authorization as json', async function () {
      api
        .get(`/oauth/authorizations/${authorizationID}`)
        .reply(200, authorization)

      const {stdout} = await runCommand(AuthorizationsInfo, [authorizationID, '--json'])

      const authJSON = JSON.parse(stdout)
      expect(authJSON.id).to.eql(authorization.id)
      expect(authJSON.description).to.eql(authorization.description)
    })
  })
})
