import {APIClient} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import {restore, stub} from 'sinon'

import Whoami, {formatExpiry} from '../../../../src/commands/auth/whoami.js'

describe('auth:whoami', function () {
  let api: nock.Scope

  beforeEach(function () {
    api = nock('https://api.heroku.com')
    // an api without the granular scopes feature answers 404 here
    api.get('/oauth/authorizations/current').optionally().reply(404, {id: 'not_found', message: 'Not found'})
    stub(APIClient.prototype, 'auth').get(() => 'foobar')
  })

  afterEach(function () {
    delete process.env.HEROKU_API_KEY
    api.done()
    nock.cleanAll()
    restore()
  })

  it('shows user email when logged in', async function () {
    api
      .get('/account')
      .reply(200, {email: 'gandalf@example.com'})

    const {stdout} = await runCommand(Whoami, [])

    expect(stdout).to.equal('gandalf@example.com\n')
  })

  it('exits with status 100 when not logged in', async function () {
    api
      .get('/account')
      .reply(401)

    const {error} = await runCommand(Whoami, [])

    expect(error?.oclif?.exit).to.equal(100)
  })

  it('shows a warning when the HEROKU_API_KEY env var is set', async function () {
    process.env.HEROKU_API_KEY = 'foobar'
    api
      .get('/account')
      .reply(200, {email: 'gandalf@example.com'})

    const {stderr, stdout} = await runCommand(Whoami, [])

    expect(stderr).to.contain('Warning: HEROKU_API_KEY is set')
    expect(stdout).to.equal('gandalf@example.com\n')
  })

  describe('with a scoped token', function () {
    // Computed per call, not when mocha loads the file: the full suite reaches these tests minutes later.
    const inAboutTwoHours = () => new Date(Date.now() + (118 * 60_000) + 30_000).toISOString()
    const grant = (label: string, extra: object) => ({
      access: 'write', dangerous: false, group: 'x', label, scope: 'x', ...extra,
    })
    const myApp = [{id: 'a1', name: 'my-app'}]
    const current = (scope: string[]) => ({
      apps: myApp,
      description: 'agent: deploy my-app',
      expires_at: inAboutTwoHours(),
      grants: [
        grant('Code and releases: write', {apps: myApp}),
        grant('Dynos: write', {apps: myApp}),
        grant('Members: read', {team: {id: 't1', name: 'my-team'}}),
        grant('Logs: read', {apps: null}),
      ],
      scope,
    })

    beforeEach(function () {
      nock.cleanAll()
      api = nock('https://api.heroku.com')
    })

    it('prints the email on stdout and the summary on stderr when it has identity', async function () {
      api
        .get('/oauth/authorizations/current').reply(200, current(['identity', 'app:a1.dynos.write']))
        .get('/account').reply(200, {email: 'gandalf@example.com'})

      const {stderr, stdout} = await runCommand(Whoami, [])

      expect(stdout).to.equal('gandalf@example.com\n')
      expect(stderr).to.include('Scoped token "agent: deploy my-app", expires in 1h 58m\n')
      expect(stderr).to.include('  my-app: Code and releases: write, Dynos: write\n')
      expect(stderr).to.include('  team my-team: Members: read\n')
      expect(stderr).to.include('  every app: Logs: read\n')
    })

    it('shows a device login\'s description beside the expiry', async function () {
      api.get('/oauth/authorizations/current').reply(200, {
        ...current(['app:selected.dynos.write']),
        description: 'Heroku CLI: laptop.local',
        expires_at: new Date(Date.now() + (7 * 3_600_000) + (59 * 60_000) + 30_000).toISOString(),
      })

      const {stderr} = await runCommand(Whoami, [])

      expect(stderr).to.include('Scoped token "Heroku CLI: laptop.local", expires in 7h 59m\n')
    })

    it('says which saved authorization a named login is from', async function () {
      api.get('/oauth/authorizations/current').reply(200, {
        ...current(['app:selected.dynos.write']),
        parent: {id: 'p1', name: 'deploy-bot'},
      })
      api.get('/oauth/authorizations/current').reply(200, {...current(['app:selected.dynos.write']), parent: null})

      const named = await runCommand(Whoami, [])
      const plain = await runCommand(Whoami, [])

      expect(named.stderr).to.match(/Scoped token ".*", expires in \d+h \d+m, from deploy-bot\n/)
      expect(plain.stderr).not.to.include('from deploy-bot')
    })

    it('names the saved authorization once, though api\'s description ends with it', async function () {
      api.get('/oauth/authorizations/current').reply(200, {
        ...current(['app:selected.dynos.write']),
        description: 'Heroku CLI: laptop.local (deploy-bot)',
        parent: {id: 'p1', name: 'deploy-bot'},
      })
      api.get('/oauth/authorizations/current').reply(200, {
        ...current(['app:selected.dynos.write']),
        description: 'my (deploy-bot) notes',
        parent: {id: 'p1', name: 'deploy-bot'},
      })

      const login = await runCommand(Whoami, [])
      const other = await runCommand(Whoami, [])

      expect(login.stderr).to.match(/Scoped token "Heroku CLI: laptop\.local", expires in \d+h \d+m, from deploy-bot\n/)
      expect(other.stderr).to.include('"my (deploy-bot) notes"')
    })

    it('without identity prints only the summary and does not call /account', async function () {
      api.get('/oauth/authorizations/current').reply(200, current(['app:a1.dynos.write']))

      const {error, stderr, stdout} = await runCommand(Whoami, [])

      expect(error).to.be.undefined
      expect(stdout).to.equal('')
      expect(stderr).to.include('Scoped token "agent: deploy my-app"')
    })

    it('carries on when /account is denied for lack of identity', async function () {
      api
        .get('/oauth/authorizations/current').reply(200, current(['identity']))
        .get('/account').reply(403, {id: 'insufficient_scope', message: 'no', scope: 'identity'})

      const {error, stderr, stdout} = await runCommand(Whoami, [])

      expect(error).to.be.undefined
      expect(stdout).to.equal('')
      expect(stderr).to.include('Scoped token')
    })

    it('--json prints the authorization plus the email', async function () {
      api
        .get('/oauth/authorizations/current').reply(200, current(['identity']))
        .get('/account').reply(200, {email: 'gandalf@example.com'})

      const {stdout} = await runCommand(Whoami, ['--json'])
      const out = JSON.parse(stdout)

      expect(out.email).to.equal('gandalf@example.com')
      expect(out.description).to.equal('agent: deploy my-app')
      expect(out.grants).to.have.length(4)
    })

    it('--json without identity has no email', async function () {
      api.get('/oauth/authorizations/current').reply(200, current(['app:a1.dynos.write']))

      const {stdout} = await runCommand(Whoami, ['--json'])

      expect(JSON.parse(stdout)).not.to.have.property('email')
    })
  })

  describe('with a static token', function () {
    beforeEach(function () {
      nock.cleanAll()
      api = nock('https://api.heroku.com')
    })

    it('prints only the email when /current has no grants', async function () {
      api
        .get('/oauth/authorizations/current').reply(200, {description: 'x', grants: [], scope: ['global']})
        .get('/account').reply(200, {email: 'gandalf@example.com'})

      const {stderr, stdout} = await runCommand(Whoami, [])

      expect(stdout).to.equal('gandalf@example.com\n')
      expect(stderr).to.equal('')
    })

    it('--json adds the email to the /current body', async function () {
      api
        .get('/oauth/authorizations/current').reply(200, {description: 'x', grants: [], scope: ['global']})
        .get('/account').reply(200, {email: 'gandalf@example.com'})

      const {stdout} = await runCommand(Whoami, ['--json'])

      expect(JSON.parse(stdout)).to.include({description: 'x', email: 'gandalf@example.com'})
    })

    it('answers 100 on a 403 /current followed by a 401 /account', async function () {
      api
        .get('/oauth/authorizations/current').reply(403, {id: 'forbidden', message: 'no'})
        .get('/account').reply(401)

      const {error} = await runCommand(Whoami, [])

      expect(error?.oclif?.exit).to.equal(100)
    })
  })

  describe('formatExpiry', function () {
    const now = Date.parse('2026-12-15T00:00:00Z')

    it('formats the time left', function () {
      expect(formatExpiry(null, now)).to.equal('does not expire')
      expect(formatExpiry('2026-12-14T23:00:00Z', now)).to.equal('expired')
      expect(formatExpiry('2026-12-15T00:42:00Z', now)).to.equal('expires in 42m')
      expect(formatExpiry('2026-12-15T01:58:00Z', now)).to.equal('expires in 1h 58m')
      expect(formatExpiry('2026-12-18T05:00:00Z', now)).to.equal('expires in 3d 5h')
    })
  })
})
