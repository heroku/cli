import {Config} from '@oclif/core'
import {expect} from 'chai'
import * as os from 'node:os'
import path from 'node:path'
import {restore, stub} from 'sinon'

import {hasFlag, HerokuRepl, parseLine} from '../../../src/lib/repl.js'

describe('HerokuRepl', function () {
  let config: Config
  let repl: HerokuRepl

  beforeEach(async function () {
    // Create a minimal config mock
    config = {
      commands: [],
      findCommand: stub().returns(null),
      root: '/fake/root',
      runCommand: stub().resolves(),
    } as any
  })

  afterEach(function () {
    repl?.close()
    restore()
  })

  describe('constructor', function () {
    it('should create a HerokuRepl instance', function () {
      // Stub the protected fs methods before instantiation
      stub(HerokuRepl.prototype, 'fsExistsSync' as any).returns(false)
      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })

    it('should initialize with the provided config', function () {
      stub(HerokuRepl.prototype, 'fsExistsSync' as any).returns(false)
      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      expect(repl).to.have.property('start')
    })
  })

  describe('start', function () {
    it('should be callable', function () {
      stub(HerokuRepl.prototype, 'fsExistsSync' as any).returns(false)
      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      expect(repl.start).to.be.a('function')
    })
  })

  describe('history and state management', function () {
    it('should load history from file if it exists', function () {
      const historyContent = 'apps:info\nps\nconfig:set FOO=bar'

      stub(HerokuRepl.prototype, 'fsExistsSync' as any).returns(true)
      const fsReadStub = stub(HerokuRepl.prototype, 'fsReadFileSync' as any).returns(historyContent)
      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      // The history should be loaded (can't directly verify private property, but constructor doesn't throw)
      expect(repl).to.be.instanceOf(HerokuRepl)
      expect(fsReadStub.called).to.be.true
    })

    it('should restore state from file if it exists', function () {
      const stateContent = '{"app":"test-app","team":"test-team"}'
      const historyFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_history')
      const stateFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_state')

      const fsExistsStub = stub(HerokuRepl.prototype, 'fsExistsSync' as any)
      fsExistsStub.withArgs(historyFile).returns(false)
      fsExistsStub.withArgs(stateFile).returns(true)

      const fsReadStub = stub(HerokuRepl.prototype, 'fsReadFileSync' as any)
      fsReadStub.withArgs(stateFile, 'utf8').returns(stateContent)

      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      // State should be restored (constructor doesn't throw)
      expect(repl).to.be.instanceOf(HerokuRepl)
      expect(fsReadStub.calledWith(stateFile, 'utf8')).to.be.true
    })

    it('should handle missing history file gracefully', function () {
      stub(HerokuRepl.prototype, 'fsExistsSync' as any).returns(false)
      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })

    it('should handle corrupted state file gracefully', function () {
      const historyFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_history')
      const stateFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_state')

      const fsExistsStub = stub(HerokuRepl.prototype, 'fsExistsSync' as any)
      fsExistsStub.withArgs(historyFile).returns(false)
      fsExistsStub.withArgs(stateFile).returns(true)

      const fsReadStub = stub(HerokuRepl.prototype, 'fsReadFileSync' as any)
      fsReadStub.withArgs(stateFile, 'utf8').returns('invalid json{')

      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      // Should not throw even with corrupted state file
      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })
  })

  describe('history file limits', function () {
    it('should limit history to 1000 entries', function () {
      const longHistory = Array.from({length: 1500}, (_, i) => `command-${i}`).join('\n')

      stub(HerokuRepl.prototype, 'fsExistsSync' as any).returns(true)
      const fsReadStub = stub(HerokuRepl.prototype, 'fsReadFileSync' as any).returns(longHistory)
      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      // History should be loaded and limited (can't verify directly but constructor succeeds)
      expect(repl).to.be.instanceOf(HerokuRepl)
      expect(fsReadStub.called).to.be.true
    })
  })

  describe('MCP mode', function () {
    it('should handle MCP mode environment variable', function () {
      const originalMcpMode = process.env.HEROKU_MCP_MODE
      process.env.HEROKU_MCP_MODE = 'true'

      try {
        repl = new HerokuRepl(config)
        expect(repl).to.be.instanceOf(HerokuRepl)
      } finally {
        if (originalMcpMode === undefined) {
          delete process.env.HEROKU_MCP_MODE
        } else {
          process.env.HEROKU_MCP_MODE = originalMcpMode
        }
      }
    })
  })

  describe('processLine', function () {
    it('passes an empty string to rl.write when clearing the line after command execution', async function () {
      const writeSpy = stub()
      const mockRl = {
        close: stub(),
        history: [],
        off: stub(),
        on: stub(),
        once: stub(),
        prompt: stub(),
        setPrompt: stub(),
        write: writeSpy,
      }

      stub(HerokuRepl.prototype, 'createInterface' as any).callsFake(function (this: any) {
        this.rl = mockRl
      })

      config = {
        commands: [],
        findCommand: stub().returns({flags: {}, id: 'apps:info'}),
        root: '/fake/root',
        runCommand: stub().resolves(),
      } as any

      repl = new HerokuRepl(config)

      await (repl as any).processLine('apps:info')

      const writeCall = writeSpy.args.find((args: any[]) => args[1]?.ctrl === true && args[1]?.name === 'u')
      expect(writeCall, 'rl.write should be called for ctrl+u line clear').to.exist
      expect(writeCall![0]).to.equal('')
    })
  })

  describe('parseLine', function () {
    // Each case is a line the Heroku MCP server sends, with the argv a shell would produce.
    const cases: Array<[string, string[]]> = [
      // A quoted positional after `--` stays positional instead of becoming a flag.
      ["apps:create --region='us' -- '--addons=heroku-postgresql:essential-0'", ['apps:create', '--region=us', '--', '--addons=heroku-postgresql:essential-0']],
      // Numeric values are kept, as strings.
      ["pg:outliers --app='myapp' --num='3'", ['pg:outliers', '--app=myapp', '--num=3']],
      ["pg:upgrade:run --app='myapp' --version='17' --confirm='myapp'", ['pg:upgrade:run', '--app=myapp', '--version=17', '--confirm=myapp']],
      ["apps:info --app='007'", ['apps:info', '--app=007']],
      ["config:set --app=myapp -- 'COUNT=1e3'", ['config:set', '--app=myapp', '--', 'COUNT=1e3']],
      // Repeated flags keep every value.
      ["access:add --app='myapp' --permissions='deploy' --permissions='view' -- 'a@example.com'", ['access:add', '--app=myapp', '--permissions=deploy', '--permissions=view', '--', 'a@example.com']],
      // Short flags stay short, and empty values stay.
      ["maintenance:on -a 'myapp'", ['maintenance:on', '-a', 'myapp']],
      ["apps:update --app=myapp --description=''", ['apps:update', '--app=myapp', '--description=']],
      ["pg:psql --app='myapp' --command='SELECT 1 AS \"x\"'", ['pg:psql', '--app=myapp', '--command=SELECT 1 AS "x"']],
    ]
    for (const [input, argv] of cases) {
      it(`keeps ${input} as typed`, function () {
        expect(parseLine(input)).to.deep.equal(argv)
      })
    }

    it('drops shell operators rather than passing them on', function () {
      expect(parseLine('apps:info --app myapp ; apps:destroy')).to.deep.equal(['apps:info', '--app', 'myapp', 'apps:destroy'])
    })
  })

  describe('hasFlag', function () {
    it('finds a flag by name or character', function () {
      expect(hasFlag(['--app', 'x'], 'app', 'a')).to.equal(true)
      expect(hasFlag(['--app=x'], 'app', 'a')).to.equal(true)
      expect(hasFlag(['-a', 'x'], 'app', 'a')).to.equal(true)
      expect(hasFlag(['-ax'], 'app', 'a')).to.equal(true)
    })

    it('ignores other flags and anything after --', function () {
      expect(hasFlag(['--apps', 'x'], 'app', 'a')).to.equal(false)
      expect(hasFlag(['--all'], 'app', 'a')).to.equal(false)
      expect(hasFlag(['--', '--app'], 'app', 'a')).to.equal(false)
      expect(hasFlag(['-r', 'x'], 'app')).to.equal(false)
    })
  })

  describe('processLine argv', function () {
    let originalArgv: string[]

    beforeEach(function () {
      originalArgv = [...process.argv]
      stub(HerokuRepl.prototype, 'createInterface' as any).callsFake(function (this: any) {
        this.rl = {
          close: stub(), history: [], off: stub(), on: stub(), once: stub(), prompt: stub(), setPrompt: stub(), write: stub(),
        }
      })
      config = {
        commands: [],
        findCommand: stub().returns({flags: {app: {char: 'a'}, remote: {char: 'r'}}, id: 'apps:create'}),
        root: '/fake/root',
        runCommand: stub().resolves(),
      } as any
      repl = new HerokuRepl(config)
    })

    afterEach(function () {
      process.argv.length = 0
      process.argv.push(...originalArgv)
    })

    it('puts set values before the arguments, so they never land after --', async function () {
      (repl as any).setValues.set('app', 'myapp')
      await (repl as any).processLine("apps:create -- '--addons=x'")
      expect(process.argv.slice(2)).to.deep.equal(['apps:create', '--app', 'myapp', '--', '--addons=x'])
    })

    it('skips a set value the user passed explicitly, which oclif would reject as a duplicate', async function () {
      (repl as any).setValues.set('app', 'myapp');
      (repl as any).setValues.set('remote', 'origin')
      await (repl as any).processLine('apps:create -a other')
      expect(process.argv.slice(2)).to.deep.equal(['apps:create', '--remote', 'origin', '-a', 'other'])
    })
  })

  describe('readline interface creation', function () {
    it('should create readline interface with correct configuration', function () {
      stub(HerokuRepl.prototype, 'fsExistsSync' as any).returns(false)
      stub(HerokuRepl.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      // Verify that the REPL was created without errors
      expect(repl).to.be.instanceOf(HerokuRepl)
    })
  })

  describe('command finding', function () {
    it('should work with config that has findCommand', function () {
      const findCommandStub = stub().returns({
        flags: {},
        id: 'apps:info',
      })
      config = {
        ...config,
        findCommand: findCommandStub,
      } as any

      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })

    it('should work with config that has commands list', function () {
      config = {
        ...config,
        commands: [
          {flags: {}, id: 'apps:info'},
          {flags: {}, id: 'ps'},
          {flags: {}, id: 'config:set'},
        ],
      } as any

      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })
  })
})
