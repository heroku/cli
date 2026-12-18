import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'

import AuthorizationsUpdate from '../../../../src/commands/authorizations/update.js'

describe('authorizations:update', function () {
  let api: nock.Scope
  const authorizationID = '4UTHOri24tIoN-iD-3X4mPl3'

  beforeEach(function () {
    api = nock('https://api.heroku.com')
  })

  afterEach(function () {
    api.done()
    nock.cleanAll()
  })

  it('updates the authorization', async function () {
    api
      .patch(
        `/oauth/authorizations/${authorizationID}`,
        {client: {id: '100', secret: 'secret'}, description: 'awesome'},
      )
      .reply(
        200,
        {
          access_token: {token: 'secrettoken'},
          description: 'awesome',
          id: '100',
          scope: ['global'],
        },
      )

    const {stdout} = await runCommand(AuthorizationsUpdate, [authorizationID, '--client-id', '100', '--client-secret', 'secret', '--description', 'awesome'])

    expect(stdout).to.eq('Client:      <none>\n'
      + 'ID:          100\n'
      + 'Description: awesome\n'
      + 'Scope:       global\n'
      + 'Token:       secrettoken\n')
  })

  it('sends --name, and null for an empty --name', async function () {
    api
      .patch(`/oauth/authorizations/${authorizationID}`, {name: 'deploy-bot'})
      .reply(200, {description: 'd', id: '100', name: 'deploy-bot', scope: ['app:selected.dynos.write']})
    api
      .patch(`/oauth/authorizations/${authorizationID}`, {name: null})
      .reply(200, {description: 'd', id: '100', name: null, scope: ['app:selected.dynos.write']})

    const named = await runCommand(AuthorizationsUpdate, [authorizationID, '--name', 'deploy-bot'])
    const cleared = await runCommand(AuthorizationsUpdate, [authorizationID, '--name', ''])

    expect(named.stdout).to.contain('Name:        deploy-bot\n')
    expect(cleared.stdout).not.to.contain('Name:')
  })
})
