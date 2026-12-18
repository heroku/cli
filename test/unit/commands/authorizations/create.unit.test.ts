import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'

import AuthorizationsCreate from '../../../../src/commands/authorizations/create.js'

describe('authorizations:create', function () {
  let api: nock.Scope

  beforeEach(function () {
    api = nock('https://api.heroku.com')
  })

  afterEach(function () {
    api.done()
    nock.cleanAll()
  })

  it('creates the authorization', async function () {
    api
      .post('/oauth/authorizations', {description: 'awesome'})
      .reply(201, {access_token: {token: 'secrettoken'}, scope: ['global']})

    const {stdout} = await runCommand(AuthorizationsCreate, ['--description', 'awesome'])

    expect(stdout).to.contain('Client: <none>\n')
    expect(stdout).to.contain('Scope:  global\n')
    expect(stdout).to.contain('Token:  secrettoken\n')
  })

  it('sends --name', async function () {
    api
      .post('/oauth/authorizations', {name: 'deploy-bot', scope: ['app:selected.dynos.write']})
      .reply(201, {access_token: {token: 'secrettoken'}, name: 'deploy-bot', scope: ['app:selected.dynos.write']})

    const {stdout} = await runCommand(AuthorizationsCreate, ['--name', 'deploy-bot', '--scope', 'app:selected.dynos.write'])

    expect(stdout).to.contain('Name:   deploy-bot\n')
  })

  context('with short flag', function () {
    it('only prints token', async function () {
      api
        .post('/oauth/authorizations', {expires_in: '10000'})
        .reply(201, {access_token: {token: 'secrettoken'}, scope: ['global']})

      const {stdout} = await runCommand(AuthorizationsCreate, ['--expires-in', '10000', '--short'])

      expect(stdout).to.equal('secrettoken\n')
    })
  })

  context('with json flag', function () {
    it('prints json', async function () {
      api
        .post('/oauth/authorizations', {})
        .reply(201, {access_token: {token: 'secrettoken'}, scope: ['global']})

      const {stdout} = await runCommand(AuthorizationsCreate, ['--json'])

      const json = JSON.parse(stdout)
      expect(json.access_token).to.contain({token: 'secrettoken'})
      expect(json.scope).to.contain('global')
    })
  })

  context('with team flag', function () {
    it('creates the authorization for the team', async function () {
      api
        .matchHeader('accept', 'application/vnd.heroku+json; version=3.sdk')
        .post('/teams/my-team/oauth/authorizations', {description: 'awesome'})
        .reply(201, {access_token: {token: 'secrettoken'}, scope: ['global']})

      const {stdout} = await runCommand(AuthorizationsCreate, ['--description', 'awesome', '--team', 'my-team'])

      expect(stdout).to.contain('Client: <none>\n')
      expect(stdout).to.contain('Scope:  global\n')
      expect(stdout).to.contain('Token:  secrettoken\n')
    })
  })
})
