import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import {formatDistanceToNow} from 'date-fns'
import nock from 'nock'

import AuthorizationsInfo from '../../../../src/commands/authorizations/info.js'

describe('authorizations:info', function () {
  let api: nock.Scope

  beforeEach(function () {
    api = nock('https://api.heroku.com')
  })

  afterEach(function () {
    api.done()
    nock.cleanAll()
  })

  const authorizationID = '4UTHOri24tIoN-iD-3X4mPl3'
  const authorization = {
    access_token: {token: 'secrettoken'},
    description: 'desc',
    id: authorizationID,
    scope: ['global'],
    updated_at: new Date(0),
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
      + `Updated at:  ${new Date(0)} (${formatDistanceToNow(new Date(0))} ago)\n`)
  })

  it('shows expires in', async function () {
    api
      .get(`/oauth/authorizations/${authorizationID}`)
      .reply(200, authorizationWithExpiration)

    const {stdout} = await runCommand(AuthorizationsInfo, [authorizationID])

    expect(stdout).to.contain('(in 1 day)')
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

  it('shows the name and the logins of a saved authorization', async function () {
    api
      .get(`/oauth/authorizations/${authorizationID}`)
      .reply(200, {
        ...authorization,
        logins: [
          {created_at: '2026-12-18T10:00:00Z', description: 'Heroku CLI: laptop.local (deploy-bot)', expires_at: '2026-12-18T18:00:00Z', id: 'l1'},
          {description: 'Heroku CLI: ci-box (deploy-bot)', expires_at: null, id: 'l2'},
        ],
        name: 'deploy-bot',
      })

    const {stdout} = await runCommand(AuthorizationsInfo, [authorizationID])

    expect(stdout).to.contain('Name:')
    expect(stdout).to.contain('deploy-bot')
    expect(stdout).to.contain('Heroku CLI: laptop.local (deploy-bot) (expires 2026-12-18T18:00:00Z)')
    expect(stdout).to.contain('Heroku CLI: ci-box (deploy-bot) (does not expire)')
  })

  it('shows "Login from" for a child, and nothing extra when the fields are null or empty', async function () {
    api
      .get(`/oauth/authorizations/${authorizationID}`)
      .reply(200, {...authorization, logins: [], name: null, parent: {id: 'p1', name: 'deploy-bot'}})
    api
      .get(`/oauth/authorizations/${authorizationID}`)
      .reply(200, {...authorization, logins: [], name: null, parent: null})

    const child = await runCommand(AuthorizationsInfo, [authorizationID])
    const plain = await runCommand(AuthorizationsInfo, [authorizationID])

    expect(child.stdout).to.contain('Login from:  deploy-bot\n')
    expect(child.stdout).not.to.contain('Name:')
    expect(child.stdout).not.to.contain('Logins:')
    expect(plain.stdout).not.to.contain('Login from')
    expect(plain.stdout).not.to.contain('Logins')
  })
})
