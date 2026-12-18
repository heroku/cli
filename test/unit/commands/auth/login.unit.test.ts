import {APIClient} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import {SinonStub, stub} from 'sinon'

import Login from '../../../../src/commands/auth/login.js'
import Git from '../../../../src/lib/git/git.js'

describe('auth:login', function () {
  let api: nock.Scope
  let configureCredentialHelperStub: SinonStub
  let eraseCredentialsStub: SinonStub
  let loginStub: SinonStub
  let savedApiKey: string | undefined

  beforeEach(function () {
    api = nock('https://api.heroku.com')

    savedApiKey = process.env.HEROKU_API_KEY
    delete process.env.HEROKU_API_KEY

    configureCredentialHelperStub = stub(Git.prototype, 'configureCredentialHelper').resolves()
    eraseCredentialsStub = stub(Git.prototype, 'eraseCredentials').resolves()
    loginStub = stub(APIClient.prototype, 'login').resolves()
  })

  afterEach(function () {
    api.done()
    nock.cleanAll()

    if (savedApiKey !== undefined) {
      process.env.HEROKU_API_KEY = savedApiKey
    }

    configureCredentialHelperStub.restore()
    eraseCredentialsStub.restore()
    loginStub.restore()
  })

  it('displays the logged in user', async function () {
    api
      .get('/account')
      .reply(200, {email: 'user@example.com'})

    const {stdout} = await runCommand(Login, [])

    expect(stdout).to.contain('Logged in as user@example.com')
  })

  it('configures git credential helper after successful login', async function () {
    api
      .get('/account')
      .reply(200, {
        email: 'user@example.com',
      })

    await runCommand(Login, [])

    expect(configureCredentialHelperStub.calledOnce).to.be.true
  })

  it('rejects stale git credentials after successful login', async function () {
    api
      .get('/account')
      .reply(200, {
        email: 'user@example.com',
      })

    await runCommand(Login, [])

    expect(eraseCredentialsStub.calledOnce).to.be.true
  })

  it('does not perform git operations if not logged in', async function () {
    loginStub.rejects(new Error('Not logged in'))

    await runCommand(Login, [])

    expect(configureCredentialHelperStub.notCalled).to.be.true
    expect(eraseCredentialsStub.notCalled).to.be.true
  })

  it('does not fail login if git credential helper configuration fails', async function () {
    configureCredentialHelperStub.rejects(new Error('Git not found'))

    api
      .get('/account')
      .reply(200, {
        email: 'user@example.com',
      })

    const {error} = await runCommand(Login, [])

    expect(error).to.be.undefined
    expect(configureCredentialHelperStub.calledOnce).to.be.true
  })

  it('does not fail login if git credential deletion fails', async function () {
    eraseCredentialsStub.rejects(new Error('Git not found'))

    api
      .get('/account')
      .reply(200, {
        email: 'user@example.com',
      })

    const {error} = await runCommand(Login, [])

    expect(error).to.be.undefined
    expect(eraseCredentialsStub.calledOnce).to.be.true
  })

  describe('scoped login', function () {
    it('passes --scope (comma-separated), --app and --expires-in to a device login, and skips GET /account', async function () {
      const {stdout} = await runCommand(Login, [
        '--scope',
        'app:selected.dynos.write,app:selected.logs.read',
        '-a',
        'app-one',
        '-a',
        'app-two',
        '--expires-in',
        '3600',
        '--device',
      ])

      expect(loginStub.calledOnce).to.be.true
      const opts = loginStub.firstCall.args[0]
      expect(opts.method).to.equal('device')
      expect(opts.scope).to.deep.equal(['app:selected.dynos.write', 'app:selected.logs.read'])
      expect(opts.apps).to.deep.equal(['app-one', 'app-two'])
      expect(opts.expiresIn).to.equal(3600)
      expect(opts.device).to.be.true
      // api has no /account interceptor: a request for it would fail the login
      expect(stdout).to.contain('Logged in with a scoped token')
      expect(configureCredentialHelperStub.calledOnce).to.be.true
    })

    it('passes --template through', async function () {
      await runCommand(Login, ['--template', 'deploy'])

      const opts = loginStub.firstCall.args[0]
      expect(opts.method).to.equal('device')
      expect(opts.template).to.equal('deploy')
      expect(opts.scope).to.be.undefined
    })

    it('refuses --scope with --template', async function () {
      const {error} = await runCommand(Login, ['--scope', 'app:selected.write', '--template', 'scale'])

      expect(error?.message).to.contain('cannot also be provided')
      expect(loginStub.notCalled).to.be.true
    })

    it('refuses --scope with -i', async function () {
      const {error} = await runCommand(Login, ['--scope', 'app:selected.write', '-i'])

      expect(error?.message).to.contain('cannot also be provided')
      expect(loginStub.notCalled).to.be.true
    })

    it('refuses --app or --device without a scope', async function () {
      const {error} = await runCommand(Login, ['--device'])

      expect(error?.message).to.contain('need --scope, --template or --authorization')
      expect(loginStub.notCalled).to.be.true
    })

    it('--authorization passes the name, with --device and --expires-in, no scope, and skips GET /account', async function () {
      const {stdout} = await runCommand(Login, ['--authorization', 'deploy-bot', '--device', '--expires-in', '3600'])

      const opts = loginStub.firstCall.args[0]
      expect(opts.method).to.equal('device')
      expect(opts.authorization).to.equal('deploy-bot')
      expect(opts.scope).to.be.undefined
      expect(opts.template).to.be.undefined
      expect(opts.apps).to.be.undefined
      expect(opts.device).to.be.true
      expect(opts.expiresIn).to.equal(3600)
      expect(stdout).to.contain('Logged in as deploy-bot')
    })

    for (const other of [['--scope', 'app:selected.write'], ['--template', 'scale'], ['-a', 'my-app'], ['-i']]) {
      it(`refuses --authorization with ${other[0]}`, async function () {
        const {error} = await runCommand(Login, ['--authorization', 'deploy-bot', ...other])

        expect(error?.message).to.contain('cannot also be provided')
        expect(loginStub.notCalled).to.be.true
      })
    }

    it('a plain login sends no scope, and still reads /account', async function () {
      api.get('/account').reply(200, {email: 'user@example.com'})

      const {stdout} = await runCommand(Login, ['-e', '3600'])

      const opts = loginStub.firstCall.args[0]
      expect(opts.scope).to.be.undefined
      expect(opts.template).to.be.undefined
      expect(opts.method).to.be.undefined
      expect(opts.expiresIn).to.equal(3600)
      expect(stdout).to.contain('Logged in as user@example.com')
    })
  })
})
