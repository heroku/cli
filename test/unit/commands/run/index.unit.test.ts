import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import * as sinon from 'sinon'

import Run from '../../../../src/commands/run/index.js'
import Dyno from '../../../../src/lib/run/dyno.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'

type FakePlatform = {
  account: {getWithDelinquency: sinon.SinonStub}
  app: {info: sinon.SinonStub}
  dyno: {run: sinon.SinonStub}
  formation: {list: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    account: {getWithDelinquency: sinon.stub()},
    app: {info: sinon.stub()},
    dyno: {run: sinon.stub()},
    formation: {list: sinon.stub()},
  }
}

describe('run', function () {
  const originalProcessArgv = [...process.argv]
  let fakePlatform: FakePlatform
  let sdkMock: MockSDK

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
    fakePlatform = buildFakePlatform()
    sdkMock = mockSDKPlatform(fakePlatform)
    nock.cleanAll()
    nock.disableNetConnect()
  })

  afterEach(function () {
    if (process.env.ENABLE_NET_CONNECT === 'true') {
      nock.enableNetConnect()
    } else {
      nock.disableNetConnect()
    }

    process.argv = [...originalProcessArgv]
    sdkMock.restore()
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
      .get('/apps/myapp')
      .reply(200, {name: 'myapp', stack: {name: 'heroku-20'}})

    fakePlatform.account.getWithDelinquency.resolves({account: {email: 'test@example.com'}, delinquency: null})
    fakePlatform.dyno.run.resolves({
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

    const {error} = await runWithCliArgv(['--app', 'myapp', 'echo', 'test'])
    expect(error).to.exist

    expect(fakePlatform.account.getWithDelinquency.calledOnce).to.equal(true)
    expect(fakePlatform.dyno.run.calledOnce).to.equal(true)
    const [appId, command, options] = fakePlatform.dyno.run.firstCall.args
    expect(appId).to.equal('myapp')
    expect(command).to.equal('echo test')
    expect(options.attach).to.equal(true)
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

    let attachStub: sinon.SinonStub

    beforeEach(function () {
      attachStub = sinon.stub(Dyno.prototype, 'attach').resolves()
      fakePlatform.account.getWithDelinquency.resolves({account: {email: 'test@example.com'}, delinquency: null})
      fakePlatform.dyno.run.resolves(dynoReply)
    })

    afterEach(function () {
      attachStub.restore()
    })

    it('sends the command unchanged with the exit-status echo on non-container apps', async function () {
      fakePlatform.app.info.withArgs('myapp').resolves({name: 'myapp', stack: {name: 'heroku-24'}})

      const {error} = await runWithCliArgv(['--app', 'myapp', '--exit-code', 'false'])

      expect(error).to.be.undefined
      expect(fakePlatform.app.info.calledOnce).to.equal(true)
      expect(fakePlatform.dyno.run.firstCall.args[1]).to.equal(`false ; ${sentinel}`)
      expect(fakePlatform.formation.list.called).to.equal(false)
    })

    it('runs the command under sh -c on container apps, looking the app up once', async function () {
      fakePlatform.app.info.withArgs('myapp').resolves({name: 'myapp', stack: {name: 'container'}})
      fakePlatform.formation.list.withArgs('myapp').resolves([{type: 'web'}])

      const {error} = await runWithCliArgv(['--app', 'myapp', '--exit-code', 'false'])

      expect(error).to.be.undefined
      expect(fakePlatform.app.info.calledOnce).to.equal(true)
      expect(fakePlatform.dyno.run.firstCall.args[1]).to.equal(`sh -c 'false ; ${sentinel}'`)
    })

    it('still runs the command when the app lookup fails', async function () {
      fakePlatform.app.info.withArgs('myapp').rejects(new Error('Couldn\'t find that app.'))

      const {error} = await runWithCliArgv(['--app', 'myapp', '--exit-code', '--no-launcher', 'false'])

      expect(error).to.be.undefined
      // Once by the command, and once by Dyno after the command's lookup failed
      expect(fakePlatform.app.info.calledTwice).to.equal(true)
      expect(fakePlatform.dyno.run.firstCall.args[1]).to.equal(`false ; ${sentinel}`)
    })

    it('still checks for the launcher when the app lookup fails', async function () {
      fakePlatform.app.info.withArgs('myapp').rejects(new Error('Couldn\'t find that app.'))
      // With no stack from the command, the launcher check looks the app up itself
      const api = nock('https://api.heroku.com')
        .get('/apps/myapp')
        .reply(200, {name: 'myapp', stack: {name: 'cnb'}})

      const {error} = await runWithCliArgv(['--app', 'myapp', '--exit-code', 'false'])

      expect(error).to.be.undefined
      api.done()
      expect(fakePlatform.app.info.calledTwice).to.equal(true)
      expect(fakePlatform.dyno.run.firstCall.args[1]).to.equal(`launcher false ; ${sentinel}`)
    })
  })

  it('respects --no-launcher flag', async function () {
    nock('https://api.heroku.com')
      .get('/apps/myapp')
      .reply(200, {name: 'myapp', stack: {name: 'cnb'}})

    fakePlatform.account.getWithDelinquency.resolves({account: {email: 'test@example.com'}, delinquency: null})
    fakePlatform.dyno.run.resolves({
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

    const {error} = await runWithCliArgv([
      '--app',
      'myapp',
      '--no-launcher',
      'echo',
      'test',
    ])
    expect(error).to.exist
  })

  // NOTE: Integration test needed for 2FA prompting behavior.
  // The SDK stub is above the credentials layer, so unit tests can't verify
  // that the prompter fires on 403 two_factor responses. The SDK's
  // HerokuApiClient (via @heroku/heroku-fetch) does handle 2FA the same way
  // as the legacy this.heroku client, but this requires integration coverage.
})
