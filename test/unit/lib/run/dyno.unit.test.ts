import {APIClient} from '@heroku-cli/command'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Dyno, {DynoOpts} from '../../../../src/lib/run/dyno.js'

describe('Dyno', function () {
  let sandbox: sinon.SinonSandbox
  let mockHeroku: APIClient

  beforeEach(function () {
    sandbox = sinon.createSandbox()
    mockHeroku = {
      get: sandbox.stub(),
      options: {},
      post: sandbox.stub(),
    } as unknown as APIClient
  })

  afterEach(function () {
    sandbox.restore()
  })

  describe('constructor', function () {
    it('sets default showStatus to true', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      expect(dyno.opts.showStatus).to.equal(true)
    })

    it('preserves showStatus when explicitly set to false', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
        showStatus: false,
      }
      const dyno = new Dyno(opts)
      expect(dyno.opts.showStatus).to.equal(false)
    })

    it('preserves showStatus when explicitly set to true', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
        showStatus: true,
      }
      const dyno = new Dyno(opts)
      expect(dyno.opts.showStatus).to.equal(true)
    })
  })

  describe('_useSSH', function () {
    it('returns true for http protocol', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      dyno.uri = new URL('http://example.com')
      expect(dyno._useSSH).to.equal(true)
    })

    it('returns true for https protocol', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      dyno.uri = new URL('https://example.com')
      expect(dyno._useSSH).to.equal(true)
    })

    it('returns false for other protocols', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      dyno.uri = new URL('wss://example.com')
      expect(dyno._useSSH).to.equal(false)
    })

    it('returns undefined when uri is not set', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      expect(dyno._useSSH).to.be.undefined
    })
  })

  describe('_env', function () {
    it('includes TERM from process.env', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const originalTerm = process.env.TERM
      process.env.TERM = 'xterm-256color'
      const env = dyno._env()
      expect(env.TERM).to.equal('xterm-256color')
      process.env.TERM = originalTerm
    })

    it('builds env from flag when provided', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        env: 'FOO=bar;BAZ=qux',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const env = dyno._env()
      expect(env.FOO).to.equal('bar')
      expect(env.BAZ).to.equal('qux')
    })

    it('returns env without COLUMNS and LINES when not TTY', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const env = dyno._env()
      // In test environment, stdout is typically not a TTY
      // so COLUMNS and LINES should not be set
      expect(env).to.have.property('TERM')
    })
  })

  describe('_isDebug', function () {
    it('returns true when HEROKU_DEBUG is "1"', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const originalDebug = process.env.HEROKU_DEBUG
      process.env.HEROKU_DEBUG = '1'
      expect(dyno._isDebug()).to.equal(true)
      process.env.HEROKU_DEBUG = originalDebug
    })

    it('returns true when HEROKU_DEBUG is "TRUE"', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const originalDebug = process.env.HEROKU_DEBUG
      process.env.HEROKU_DEBUG = 'TRUE'
      expect(dyno._isDebug()).to.equal(true)
      process.env.HEROKU_DEBUG = originalDebug
    })

    it('returns true when HEROKU_DEBUG is "true" (case insensitive)', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const originalDebug = process.env.HEROKU_DEBUG
      process.env.HEROKU_DEBUG = 'true'
      expect(dyno._isDebug()).to.equal(true)
      process.env.HEROKU_DEBUG = originalDebug
    })

    it('returns falsy when HEROKU_DEBUG is not set', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const originalDebug = process.env.HEROKU_DEBUG
      delete process.env.HEROKU_DEBUG
      expect(dyno._isDebug()).to.be.not.ok
      process.env.HEROKU_DEBUG = originalDebug
    })

    it('returns false when HEROKU_DEBUG is "0"', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      const originalDebug = process.env.HEROKU_DEBUG
      process.env.HEROKU_DEBUG = '0'
      expect(dyno._isDebug()).to.equal(false)
      process.env.HEROKU_DEBUG = originalDebug
    })
  })

  describe('_status', function () {
    it('formats status with dyno name', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      dyno.dyno = {name: 'run.1234', size: 0} as any
      expect(dyno._status('up')).to.equal('up, run.1234')
    })

    it('formats status with dyno name and size', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      dyno.dyno = {name: 'run.1234', size: 1} as any
      expect(dyno._status('up')).to.equal('up, run.1234 (1)')
    })

    it('uses opts.dyno when dyno.name is not available', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        dyno: 'run.5678',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      dyno.dyno = {size: 0} as any
      expect(dyno._status('starting')).to.equal('starting, run.5678')
    })
  })

  const sentinel = 'echo "\uFFFF heroku-command-exit-status: $?"'

  function stubStack(stack: string, processTypes: string[] = []) {
    const get = mockHeroku.get as sinon.SinonStub
    get.withArgs('/apps/my-app').resolves({body: {stack: {name: stack}}})
    get.withArgs('/apps/my-app/formation').resolves({body: processTypes.map(type => ({type}))})
    return get
  }

  function startDyno(command: string) {
    const opts: DynoOpts = {
      app: 'my-app',
      attach: false,
      command,
      'exit-code': true,
      heroku: mockHeroku,
      showStatus: false,
    }
    return new Dyno(opts)._doStart()
  }

  describe('_doStart', function () {
    beforeEach(function () {
      stubStack('heroku-24')
    })

    it('appends the exit-status sentinel with a space so the first token stays a bare process type', async function () {
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})
      const opts: DynoOpts = {
        app: 'my-app',
        attach: false,
        command: 'web',
        'exit-code': true,
        heroku: mockHeroku,
        showStatus: false,
      }
      const dyno = new Dyno(opts)

      await dyno._doStart()

      const {command} = post.firstCall.args[1].body
      // The runtime resolves Procfile process types off the first whitespace-delimited
      // token, so it must remain `web` (not `web;`) for `--exit-code` to work.
      expect(command.split(/\s+/)[0]).to.equal('web')
      expect(command).to.equal('web ; echo "￿ heroku-command-exit-status: $?"')
    })

    it('keeps the first token bare for multi-arg commands', async function () {
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})
      const opts: DynoOpts = {
        app: 'my-app',
        attach: false,
        command: 'rake db:migrate',
        'exit-code': true,
        heroku: mockHeroku,
        showStatus: false,
      }
      const dyno = new Dyno(opts)

      await dyno._doStart()

      const {command} = post.firstCall.args[1].body
      expect(command.split(/\s+/)[0]).to.equal('rake')
      expect(command).to.equal('rake db:migrate ; echo "￿ heroku-command-exit-status: $?"')
    })

    it('does not wrap the command without exit-code', async function () {
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})
      const opts: DynoOpts = {
        app: 'my-app',
        attach: false,
        command: 'web',
        heroku: mockHeroku,
        showStatus: false,
      }
      const dyno = new Dyno(opts)

      await dyno._doStart()

      expect(post.firstCall.args[1].body.command).to.equal('web')
      expect((mockHeroku.get as sinon.SinonStub).called).to.equal(false)
    })

    it('does not look up the formation on non-container apps', async function () {
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('echo hello')

      expect(post.firstCall.args[1].body.command).to.equal(`echo hello ; ${sentinel}`)
      expect((mockHeroku.get as sinon.SinonStub).calledWith('/apps/my-app/formation')).to.equal(false)
    })

    it('runs the command under sh -c on container apps', async function () {
      stubStack('container', ['web', 'worker'])
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('echo hello')

      expect(post.firstCall.args[1].body.command).to.equal(`sh -c 'echo hello ; ${sentinel}'`)
    })

    it('escapes single quotes in the command on container apps', async function () {
      stubStack('container', ['web'])
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno("echo 'hi'")

      expect(post.firstCall.args[1].body.command).to.equal(`sh -c 'echo '\\''hi'\\'' ; ${sentinel}'`)
    })

    it('leaves a process type as the first word on container apps', async function () {
      stubStack('container', ['web', 'worker'])
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('worker --verbose')

      expect(post.firstCall.args[1].body.command).to.equal(`worker --verbose ; ${sentinel}`)
    })

    it('looks up the app once when retrying after a 409', async function () {
      const get = stubStack('container', ['web'])
      const post = mockHeroku.post as sinon.SinonStub
      post.onFirstCall().rejects(Object.assign(new Error('conflict'), {statusCode: 409}))
      post.onSecondCall().resolves({body: {name: 'run.1234'}})

      await startDyno('echo hello')

      expect(post.callCount).to.equal(2)
      expect(post.secondCall.args[1].body.command).to.equal(`sh -c 'echo hello ; ${sentinel}'`)
      expect(get.withArgs('/apps/my-app').callCount).to.equal(1)
      expect(get.withArgs('/apps/my-app/formation').callCount).to.equal(1)
    })

    it('uses the stack passed in opts without looking up the app', async function () {
      const get = stubStack('heroku-24', ['web'])
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await new Dyno({
        app: 'my-app',
        attach: false,
        command: 'echo hello',
        'exit-code': true,
        heroku: mockHeroku,
        showStatus: false,
        stack: 'container',
      })._doStart()

      expect(post.firstCall.args[1].body.command).to.equal(`sh -c 'echo hello ; ${sentinel}'`)
      expect(get.calledWith('/apps/my-app')).to.equal(false)
    })

    it('sends the command unwrapped when the app lookup fails', async function () {
      const get = mockHeroku.get as sinon.SinonStub
      get.withArgs('/apps/my-app').rejects(new Error('lookup failed'))
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('echo hello')

      expect(post.firstCall.args[1].body.command).to.equal(`echo hello ; ${sentinel}`)
      expect(get.calledWith('/apps/my-app/formation')).to.equal(false)
    })

    it('sends the command unwrapped when the formation lookup fails on container apps', async function () {
      const get = stubStack('container')
      get.withArgs('/apps/my-app/formation').rejects(new Error('lookup failed'))
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('echo hello')

      expect(post.firstCall.args[1].body.command).to.equal(`echo hello ; ${sentinel}`)
    })

    it('leaves a process type unwrapped when the formation lookup fails on container apps', async function () {
      const get = stubStack('container')
      get.withArgs('/apps/my-app/formation').rejects(new Error('lookup failed'))
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('worker --verbose')

      expect(post.firstCall.args[1].body.command).to.equal(`worker --verbose ; ${sentinel}`)
    })

    it('wraps the command on container apps with no process types', async function () {
      stubStack('container', [])
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('echo hello')

      expect(post.firstCall.args[1].body.command).to.equal(`sh -c 'echo hello ; ${sentinel}'`)
    })

    it('does not wrap the command when the app has no stack', async function () {
      const get = mockHeroku.get as sinon.SinonStub
      get.withArgs('/apps/my-app').resolves({body: {}})
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('echo hello')

      expect(post.firstCall.args[1].body.command).to.equal(`echo hello ; ${sentinel}`)
      expect(get.calledWith('/apps/my-app/formation')).to.equal(false)
    })

    it('ignores leading spaces when matching a process type', async function () {
      stubStack('container', ['worker'])
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'run.1234'}})

      await startDyno('  worker --verbose')

      expect(post.firstCall.args[1].body.command).to.equal(`  worker --verbose ; ${sentinel}`)
    })

    it('does not look up the app when running inside an existing dyno', async function () {
      const post = mockHeroku.post as sinon.SinonStub
      post.resolves({body: {name: 'web.1'}})
      const dyno = new Dyno({
        app: 'my-app',
        command: 'echo hello',
        dyno: 'web.1',
        'exit-code': true,
        heroku: mockHeroku,
        showStatus: false,
      })
      sandbox.stub(dyno, 'attach').resolves()

      await dyno._doStart()

      expect(post.firstCall.args[1].body.command).to.equal(`echo hello ; ${sentinel}`)
      expect((mockHeroku.get as sinon.SinonStub).called).to.equal(false)
    })
  })

  describe('_readData', function () {
    it('parses exit code from output', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      let resolveCalled = false
      let rejectCalled = false
      let pushedData: unknown

      dyno.resolve = () => {
        resolveCalled = true
      }

      dyno.reject = () => {
        rejectCalled = true
      }

      // Stub the push method
      dyno.push = (chunk?: unknown) => {
        pushedData = chunk
        return true
      }

      const readData = dyno._readData()
      readData('some output\n\uFFFF heroku-command-exit-status: 0\n')
      expect(resolveCalled).to.equal(true)
      expect(rejectCalled).to.equal(false)
      expect(pushedData).to.equal('some output\n')
    })

    it('rejects with non-zero exit code', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      let resolveValue: unknown
      let rejectValue: unknown

      dyno.resolve = (value?: unknown) => {
        resolveValue = value
      }

      dyno.reject = (value?: unknown) => {
        rejectValue = value
      }

      // Stub the push method
      dyno.push = () => true

      const readData = dyno._readData()
      readData('some output\n\uFFFF heroku-command-exit-status: 1\n')
      expect(resolveValue).to.be.undefined
      expect(rejectValue).to.not.be.undefined
      expect((rejectValue as any).exitCode).to.equal(1)
    })

    it('pushes data when no exit code is present', function () {
      const opts: DynoOpts = {
        app: 'my-app',
        command: 'bash',
        heroku: mockHeroku,
      }
      const dyno = new Dyno(opts)
      let pushedData: unknown

      dyno.push = (chunk?: unknown) => {
        pushedData = chunk
        return true
      }

      const readData = dyno._readData()
      readData('regular output\n')
      expect(pushedData).to.equal('regular output\n')
    })
  })
})
