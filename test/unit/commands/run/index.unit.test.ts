import {prompter} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import * as sinon from 'sinon'

import Run from '../../../../src/commands/run/index.js'
import Dyno from '../../../../src/lib/run/dyno.js'

describe('run', function () {
  const originalProcessArgv = [...process.argv]

  const runWithCliArgv = async (args: string[]) => {
    process.argv = [
      '/usr/local/bin/node',
      '/usr/local/bin/heroku',
      'run',
      ...args,
    ]

    return runCommand(Run, args)
  }

  beforeEach(function () {
    nock.cleanAll()
    nock.disableNetConnect()
  })

  afterEach(function () {
    nock.enableNetConnect()
    process.argv = [...originalProcessArgv]
    sinon.restore()
  })

  it('requires a command', async function () {
    nock('https://api.heroku.com')
      .get('/apps/myapp')
      .reply(200, {name: 'myapp', stack: {name: 'heroku-20'}})

    const {error} = await runCommand(Run, [
      '--app',
      'myapp',
    ])
    expect(error?.message).to.include('Usage: heroku run COMMAND')
  })

  it('creates and attaches to a dyno', async function () {
    nock('https://api.heroku.com')
      .get('/account')
      .reply(200, {email: 'test@example.com'})
      .get('/apps/myapp')
      .reply(200, {name: 'myapp', stack: {name: 'heroku-20'}})
      .post('/apps/myapp/dynos', body => {
        expect(body.attach).to.equal(true)
        return true
      })
      .reply(201, {
        attach_url: 'rendezvous://rendezvous.runtime.heroku.com:5000',
        command: 'echo test',
        created_at: '2020-01-01T00:00:00Z',
        id: '12345678-1234-1234-1234-123456789012',
        name: 'run.1234',
        size: 'basic',
        state: 'starting',
        type: 'run',
        updated_at: '2020-01-01T00:00:00Z',
      })

    // The command will try to connect to rendezvous, which will fail
    // but we can verify the API calls were made correctly
    const {error} = await runCommand(Run, [
      '--app',
      'myapp',
      'echo',
      'test',
    ])
    expect(error).to.exist
  })

  describe('--exit-code', function () {
    const sentinel = 'echo "\uFFFF heroku-command-exit-status: $?"'
    const dynoReply = {
      attach_url: 'rendezvous://rendezvous.runtime.heroku.com:5000',
      created_at: '2020-01-01T00:00:00Z',
      id: '12345678-1234-1234-1234-123456789012',
      name: 'run.1234',
      size: 'basic',
      state: 'starting',
      type: 'run',
      updated_at: '2020-01-01T00:00:00Z',
    }

    beforeEach(function () {
      sinon.stub(Dyno.prototype, 'attach').resolves()
    })

    it('sends the command unchanged with the exit-status echo on non-container apps', async function () {
      const api = nock('https://api.heroku.com')
        .get('/apps/myapp')
        .reply(200, {name: 'myapp', stack: {name: 'heroku-24'}})
        .get('/account')
        .reply(200, {email: 'test@example.com'})
        .post('/apps/myapp/dynos', body => body.command === `false ; ${sentinel}`)
        .reply(201, dynoReply)

      const {error} = await runWithCliArgv(['--app', 'myapp', '--exit-code', 'false'])

      expect(error).to.be.undefined
      expect(api.isDone()).to.equal(true)
    })

    it('runs the command under sh -c on container apps, looking the app up once', async function () {
      const api = nock('https://api.heroku.com')
        .get('/apps/myapp')
        .reply(200, {name: 'myapp', stack: {name: 'container'}})
        .get('/account')
        .reply(200, {email: 'test@example.com'})
        .get('/apps/myapp/formation')
        .reply(200, [{type: 'web'}])
        .post('/apps/myapp/dynos', body => body.command === `sh -c 'false ; ${sentinel}'`)
        .reply(201, dynoReply)

      const {error} = await runWithCliArgv(['--app', 'myapp', '--exit-code', 'false'])

      expect(error).to.be.undefined
      expect(api.isDone()).to.equal(true)
    })

    it('still runs the command when the app lookup fails', async function () {
      const api = nock('https://api.heroku.com')
        .get('/apps/myapp')
        .times(2)
        .reply(404, {id: 'not_found', message: 'Couldn\'t find that app.'})
        .get('/account')
        .reply(200, {email: 'test@example.com'})
        .post('/apps/myapp/dynos', body => body.command === `false ; ${sentinel}`)
        .reply(201, dynoReply)

      const {error} = await runWithCliArgv(['--app', 'myapp', '--exit-code', '--no-launcher', 'false'])

      expect(error).to.be.undefined
      expect(api.isDone()).to.equal(true)
    })
  })

  it('respects --no-launcher flag', async function () {
    nock('https://api.heroku.com')
      .get('/account')
      .reply(200, {email: 'test@example.com'})
      .get('/apps/myapp')
      .reply(200, {name: 'myapp', stack: {name: 'cnb'}})
      .post('/apps/myapp/dynos')
      .reply(201, {
        attach_url: 'rendezvous://rendezvous.runtime.heroku.com:5000',
        command: 'echo test',
        created_at: '2020-01-01T00:00:00Z',
        id: '12345678-1234-1234-1234-123456789012',
        name: 'run.1234',
        size: 'basic',
        state: 'starting',
        type: 'run',
        updated_at: '2020-01-01T00:00:00Z',
      })

    const {error} = await runCommand(Run, [
      '--app',
      'myapp',
      '--no-launcher',
      'echo',
      'test',
    ])
    expect(error).to.exist
  })

  it('prompts for 2FA via prompter and retries with Heroku-Two-Factor-Code header on 403 two_factor', async function () {
    const originalIsTTY = process.stdin.isTTY
    Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: true})
    const promptStub = sinon.stub(prompter, 'prompt').resolves({factor: '123456'})

    const api = nock('https://api.heroku.com')
      .get('/apps/myapp')
      .reply(200, {name: 'myapp', stack: {name: 'heroku-20'}})
      .get('/account')
      .reply(403, {id: 'two_factor', message: 'Two-factor code required'})
      .get('/account', undefined, {reqheaders: {'heroku-two-factor-code': '123456'}})
      .reply(200, {email: 'test@example.com'})
      .post('/apps/myapp/dynos')
      .reply(201, {
        attach_url: 'rendezvous://rendezvous.runtime.heroku.com:5000',
        command: 'echo test',
        created_at: '2020-01-01T00:00:00Z',
        id: '12345678-1234-1234-1234-123456789012',
        name: 'run.1234',
        size: 'basic',
        state: 'starting',
        type: 'run',
        updated_at: '2020-01-01T00:00:00Z',
      })

    try {
      const {error} = await runWithCliArgv([
        '--app',
        'myapp',
        'echo',
        'test',
      ])
      expect(error).to.exist

      expect(promptStub.calledOnce, 'prompter.prompt should be called exactly once').to.be.true
      expect(promptStub.firstCall.args[0]).to.deep.equal([{
        mask: '*',
        message: 'Two-factor code',
        name: 'factor',
        type: 'password',
      }])
      expect(api.isDone(), 'all expected requests including the 2FA-retried /account should be made').to.be.true
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: originalIsTTY})
    }
  })
})
