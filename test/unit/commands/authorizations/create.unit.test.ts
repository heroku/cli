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

  context('with --app (E14)', function () {
    it('expands --template over the apps, sent by id', async function () {
      api
        .get('/apps/my-app')
        .reply(200, {id: 'a1', name: 'my-app'})
        .post('/oauth/authorizations', {
          apps: ['a1'],
          scope: ['app:selected.info.read', 'app:selected.code.write', 'app:selected.dynos.write', 'app:selected.config-vars.write', 'app:selected.logs.read', 'app:selected.addons.read'],
        })
        .reply(201, {access_token: {token: 'secrettoken'}, apps: [{id: 'a1', name: 'my-app'}], scope: ['app:selected.code.write']})

      const {stdout} = await runCommand(AuthorizationsCreate, ['--template', 'deploy', '--app', 'my-app'])

      expect(stdout).to.contain('Apps:   my-app\n')
    })

    it('sends a granular --scope with the apps', async function () {
      api
        .get('/apps/one')
        .reply(200, {id: 'a1'})
        .get('/apps/two')
        .reply(200, {id: 'a2'})
        .post('/oauth/authorizations', {apps: ['a1', 'a2'], scope: ['app:selected.logs.read']})
        .reply(201, {access_token: {token: 'secrettoken'}, scope: ['app:selected.logs.read']})

      await runCommand(AuthorizationsCreate, ['--scope', 'app:selected.logs.read', '-a', 'one', '-a', 'two'])
    })

    it('needs --app with --template', async function () {
      const {error} = await runCommand(AuthorizationsCreate, ['--template', 'deploy'])
      expect(error?.message).to.contain('--template needs --app')
    })

    it('needs a granular scope with --app', async function () {
      const {error} = await runCommand(AuthorizationsCreate, ['--scope', 'write', '--app', 'my-app'])
      expect(error?.message).to.contain('--app needs --template or a granular --scope')
    })

    it('refuses an unknown template', async function () {
      const {error} = await runCommand(AuthorizationsCreate, ['--template', 'nope', '--app', 'my-app'])
      expect(error?.message).to.contain('Unknown template "nope"')
    })
  })

  context('when the token can\'t mint (E14)', function () {
    it('names the narrow way', async function () {
      api
        .post('/oauth/authorizations', {description: 'CI', scope: ['write']})
        .reply(403, {id: 'insufficient_scope', message: 'This token\'s scope doesn\'t allow this.'})

      const {error} = await runCommand(AuthorizationsCreate, ['-d', 'CI', '-s', 'write'])

      expect(error?.message).to.contain('This token\'s scope doesn\'t allow this.')
      expect(error?.message).to.contain('heroku authorizations:create --template deploy --app <app> --expires-in <seconds>')
    })

    it('leaves other errors alone', async function () {
      api
        .post('/oauth/authorizations', {})
        .reply(422, {id: 'invalid_params', message: 'nope'})

      const {error} = await runCommand(AuthorizationsCreate, [])

      expect(error?.message).to.contain('nope')
      expect(error?.message).to.not.contain('--template')
    })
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
