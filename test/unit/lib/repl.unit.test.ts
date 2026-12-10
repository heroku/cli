import {
  Args, Config, Flags, Parser,
} from '@oclif/core'
import {expect} from 'chai'
import * as os from 'node:os'
import path from 'node:path'
import {restore, type SinonStub, stub} from 'sinon'

import {HerokuRepl} from '../../../src/lib/repl.js'
import {ReplCompleter} from '../../../src/lib/repl/completions.js'
import {ReplStorage} from '../../../src/lib/repl/storage.js'

const stateFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_state')

/** Runs fn with HEROKU_MCP_MODE=true. The REPL reads it when it is constructed. */
async function withMcpMode<T>(fn: () => Promise<T> | T): Promise<T> {
  const original = process.env.HEROKU_MCP_MODE
  process.env.HEROKU_MCP_MODE = 'true'
  try {
    return await fn()
  } finally {
    if (original === undefined) {
      delete process.env.HEROKU_MCP_MODE
    } else {
      process.env.HEROKU_MCP_MODE = original
    }
  }
}

describe('HerokuRepl', function () {
  let config: Config
  let repl: HerokuRepl
  let fsWriteStub: SinonStub

  beforeEach(async function () {
    // close() saves `set` values; never let a test overwrite the real state file.
    fsWriteStub = stub(ReplStorage.prototype, 'fsWriteFileSync' as any)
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
      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(false)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })

    it('should initialize with the provided config', function () {
      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(false)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      expect(repl).to.have.property('start')
    })
  })

  describe('start', function () {
    it('should be callable', function () {
      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(false)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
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

      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(true)
      const fsReadStub = stub(ReplStorage.prototype, 'fsReadFileSync' as any).returns(historyContent)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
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

      const fsExistsStub = stub(ReplStorage.prototype, 'fsExistsSync' as any)
      fsExistsStub.withArgs(historyFile).returns(false)
      fsExistsStub.withArgs(stateFile).returns(true)

      const fsReadStub = stub(ReplStorage.prototype, 'fsReadFileSync' as any)
      fsReadStub.withArgs(stateFile, 'utf8').returns(stateContent)

      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      // State should be restored (constructor doesn't throw)
      expect(repl).to.be.instanceOf(HerokuRepl)
      expect(fsReadStub.calledWith(stateFile, 'utf8')).to.be.true
    })

    it('should handle missing history file gracefully', function () {
      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(false)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })

    it('should handle corrupted state file gracefully', function () {
      const historyFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_history')
      const stateFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_state')

      const fsExistsStub = stub(ReplStorage.prototype, 'fsExistsSync' as any)
      fsExistsStub.withArgs(historyFile).returns(false)
      fsExistsStub.withArgs(stateFile).returns(true)

      const fsReadStub = stub(ReplStorage.prototype, 'fsReadFileSync' as any)
      fsReadStub.withArgs(stateFile, 'utf8').returns('invalid json{')

      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
        close: stub(),
        write: stub(),
      })

      // Should not throw even with corrupted state file
      repl = new HerokuRepl(config)
      expect(repl).to.be.instanceOf(HerokuRepl)
    })
  })

  // The readline interface is recreated after every command. The files used to be re-read each time.
  it('reads the files once, and keeps history order and the set app across commands', async function () {
    const historyFile = path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.heroku_repl_history')
    stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(true)
    const fsReadStub = stub(ReplStorage.prototype, 'fsReadFileSync' as any)
    fsReadStub.withArgs(historyFile).returns('older\nold\n')
    fsReadStub.withArgs(stateFile).returns('{"app":"myapp"}')
    stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({close: stub(), write: stub()})
    stub(HerokuRepl.prototype, 'runArgv' as any).resolves()
    stub(process.stdout, 'write').returns(true)
    config = {...config, findCommand: stub().returns({flags: {}, id: 'apps:info'})} as any

    try {
      repl = new HerokuRepl(config)
      await (repl as any).processLine('apps:info')
    } finally {
      (process.stdout.write as SinonStub).restore()
    }

    expect(fsReadStub.callCount).to.equal(2)
    expect((repl as any).rl.getPrompt()).to.equal('myapp > ')
    expect((repl as any).rl.history).to.deep.equal(['apps:info', 'old', 'older'])
  })

  describe('history file limits', function () {
    it('should limit history to 1000 entries', function () {
      const longHistory = Array.from({length: 1500}, (_, i) => `command-${i}`).join('\n')

      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(true)
      const fsReadStub = stub(ReplStorage.prototype, 'fsReadFileSync' as any).returns(longHistory)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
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
    it('should handle MCP mode environment variable', async function () {
      repl = await withMcpMode(() => new HerokuRepl(config))
      expect(repl).to.be.instanceOf(HerokuRepl)
    })

    it('offers no completions, and only completes outside MCP mode', async function () {
      const complete = stub(ReplCompleter.prototype, 'complete').resolves([['apps:info'], 'ap'])

      repl = await withMcpMode(() => new HerokuRepl(config))
      expect(await (repl as any).rl.completer('ap')).to.deep.equal([[], 'ap'])
      expect(complete.called).to.equal(false)
      repl.close()

      repl = new HerokuRepl(config)
      expect(await (repl as any).rl.completer('ap')).to.deep.equal([['apps:info'], 'ap'])
    })

    // Values saved by `set` in an interactive session must not be added to MCP tool calls.
    it('neither reads nor writes the saved set values', async function () {
      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(true)
      const fsReadStub = stub(ReplStorage.prototype, 'fsReadFileSync' as any).returns('{"app":"saved-app"}')
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({close: stub(), write: stub()})

      repl = await withMcpMode(() => new HerokuRepl(config))
      expect((repl as any).setValues.size).to.equal(0)
      expect(fsReadStub.calledWith(stateFile)).to.equal(false)

      repl.close()
      expect(fsWriteStub.called).to.equal(false)
    })

    it('saves the set values on close outside MCP mode', function () {
      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(false)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({close: stub(), write: stub()})

      repl = new HerokuRepl(config)
      const {setValues} = repl as any
      setValues.set('app', 'myapp')
      repl.close()
      expect(fsWriteStub.calledWith(stateFile, '{"app":"myapp"}')).to.equal(true)
    })
  })

  describe('processLine', function () {
    beforeEach(function () {
      stub(HerokuRepl.prototype, 'runArgv' as any).resolves()
      stub(ReplStorage.prototype, 'loadHistory')
      stub(ReplStorage.prototype, 'readSetValues').returns()
    })

    // Lines written to the history stream were lost when process.exit ran before it flushed.
    it('writes the history before exiting', async function () {
      const order: string[] = []
      stub(ReplStorage.prototype, 'endHistory').callsFake(async () => {
        await Promise.resolve()
        order.push('endHistory')
      })
      stub(process, 'exit').callsFake((() => order.push('exit')) as any)
      stub(console, 'error')
      stub(HerokuRepl.prototype, 'createInterface' as any).callsFake(function (this: any) {
        this.rl = {close: stub(), prompt: stub()}
      })

      repl = new HerokuRepl(config)
      await (repl as any).processLine('exit')
      expect(order).to.deep.equal(['endHistory', 'exit'])
    })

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

  describe('processLine argv', function () {
    let originalArgv: string[]
    let runArgv: SinonStub
    let rl: Record<string, SinonStub | string[]>

    // The command's flags, as oclif's real flag builders define them.
    const accessAdd = {
      args: {email: Args.string({required: true})},
      flags: {app: Flags.string({char: 'a'}), permissions: Flags.string({multiple: true})},
    }
    const commands: Record<string, any> = {
      'access:add': {...accessAdd, id: 'access:add'},
      'apps:create': {flags: {app: Flags.string({char: 'a'}), remote: Flags.string({char: 'r'})}, id: 'apps:create'},
      logs: {
        flags: {app: Flags.string({char: 'a'}), 'dyno-name': Flags.string({aliases: ['dyno']}), tail: Flags.boolean({char: 't'})},
        id: 'logs',
      },
    }

    beforeEach(function () {
      originalArgv = [...process.argv]
      runArgv = stub(HerokuRepl.prototype, 'runArgv' as any).resolves()
      stub(ReplStorage.prototype, 'loadHistory')
      stub(ReplStorage.prototype, 'readSetValues').returns()
      stub(HerokuRepl.prototype, 'createInterface' as any).callsFake(function (this: any) {
        rl = {
          close: stub(), history: [], off: stub(), on: stub(), once: stub(), prompt: stub(), setPrompt: stub(), write: stub(),
        }
        this.rl = rl
      })
      config = {
        commands: Object.values(commands),
        findCommand: (id: string) => commands[id],
        root: '/fake/root',
        runCommand: stub().resolves(),
      } as any
      repl = new HerokuRepl(config)
    })

    afterEach(function () {
      process.argv.length = 0
      process.argv.push(...originalArgv)
    })

    async function argvFor(line: string, setValues: Record<string, string> = {}): Promise<string[]> {
      for (const [key, value] of Object.entries(setValues)) {
        (repl as any).setValues.set(key, value)
      }

      await (repl as any).processLine(line)
      expect(runArgv.calledOnce, `runArgv should run once for ${line}`).to.equal(true)
      const [argv] = runArgv.firstCall.args
      expect(process.argv.slice(2)).to.deep.equal(argv)
      return argv
    }

    it('puts set values before --, so they are never positionals', async function () {
      expect(await argvFor("apps:create -- '--addons=x'", {app: 'myapp'}))
        .to.deep.equal(['apps:create', '--app', 'myapp', '--', '--addons=x'])
    })

    it('skips a set value the user passed explicitly, which oclif would reject as a duplicate', async function () {
      expect(await argvFor('apps:create -a other', {app: 'myapp', remote: 'origin'}))
        .to.deep.equal(['apps:create', '-a', 'other', '--remote', 'origin'])
    })

    it('skips a set value the user passed by alias or in a cluster of short flags', async function () {
      expect(await argvFor('logs -ta other --dyno web.2', {app: 'myapp', 'dyno-name': 'web.1'}))
        .to.deep.equal(['logs', '-ta', 'other', '--dyno', 'web.2'])
    })

    it('ignores set values for flags the command does not have', async function () {
      expect(await argvFor('logs', {remote: 'origin'})).to.deep.equal(['logs'])
    })

    // Before the user's positionals, a `multiple` flag would take them as more values.
    it('puts set values after the positionals, which oclif then parses as typed', async function () {
      const argv = await argvFor('access:add a@example.com', {app: 'myapp', permissions: 'view'})
      expect(argv).to.deep.equal(['access:add', 'a@example.com', '--app', 'myapp', '--permissions', 'view'])

      const parsed = await Parser.parse(argv.slice(1), {...accessAdd, strict: true})
      expect(parsed.args).to.deep.equal({email: 'a@example.com'})
      expect(parsed.flags).to.deep.equal({app: 'myapp', permissions: ['view']})
    })

    it('refuses shell syntax without running the command', async function () {
      const consoleError = stub(console, 'error')
      await (repl as any).processLine('ps:restart --app myapp web.*')
      consoleError.restore()

      expect(runArgv.called).to.equal(false)
      expect(consoleError.firstCall.args[0]).to.include('"web.*" is a glob')
      expect((rl.prompt as SinonStub).called).to.equal(true)
    })

    it('reports an invalid command, with a hint when a flag comes first', async function () {
      const consoleError = stub(console, 'error')
      await (repl as any).processLine('nope')
      await (repl as any).processLine('--app myapp apps:info')
      consoleError.restore()

      expect(runArgv.called).to.equal(false)
      expect(consoleError.firstCall.args[0]).to.equal('"nope" is not a valid command.')
      expect(consoleError.secondCall.args[0]).to.include('The command name must come first')
    })

    // The MCP server waits for the end marker, so a refused line must still print one.
    it('wraps a refusal in the result markers in MCP mode', async function () {
      repl = await withMcpMode(() => new HerokuRepl(config))
      const stdout = stub(process.stdout, 'write').returns(true)
      const stderr = stub(process.stderr, 'write').returns(true)
      try {
        await (repl as any).processLine("apps:info --app 'myapp' ; apps:destroy")
      } finally {
        stdout.restore()
        stderr.restore()
      }

      expect(runArgv.called).to.equal(false)
      expect(stdout.args.map(([chunk]) => chunk)).to.deep.equal(['<<<BEGIN RESULTS>>>\n', '<<<END RESULTS>>>\n'])
      expect(stderr.firstCall.args[0]).to.include('<<<ERROR>>>\nThe REPL does not run shell syntax: ";" is an operator')
    })
  })

  describe('completer', function () {
    // Manifest-style flag definitions, as config.findCommand returns them.
    const commands: Record<string, any> = {
      'apps:create': {
        args: {},
        flags: {
          app: {char: 'a', name: 'app', type: 'option'},
          remote: {
            char: 'r', charAliases: ['R'], name: 'remote', type: 'option',
          },
        },
        id: 'apps:create',
      },
      'apps:info': {args: {}, flags: {}, id: 'apps:info'},
      logs: {
        args: {},
        flags: {
          app: {char: 'a', name: 'app', type: 'option'},
          'dyno-name': {aliases: ['dyno'], name: 'dyno-name', type: 'option'},
          tail: {char: 't', name: 'tail', type: 'boolean'},
        },
        id: 'logs',
      },
    }

    beforeEach(function () {
      stub(HerokuRepl.prototype, 'createInterface' as any).callsFake(function (this: any) {
        this.rl = {close: stub(), off: stub()}
      })
      config = {
        commands: Object.values(commands),
        findCommand: (id: string) => commands[id],
        root: '/fake/root',
        runCommand: stub().resolves(),
      } as any
      repl = new HerokuRepl(config)
    })

    it('completes command names', async function () {
      expect(await (repl as any).complete('apps:')).to.deep.equal([['apps:create', 'apps:info'], 'apps:'])
    })

    it('completes the names that set accepts', async function () {
      expect(await (repl as any).complete('set ap')).to.deep.equal([['app'], 'ap'])
    })

    it('leaves out flags already passed by character, alias or long name', async function () {
      expect(await (repl as any).complete('logs -t --')).to.deep.equal([['app', 'dyno-name'], ''])
      expect(await (repl as any).complete('logs --dyno web.1 --')).to.deep.equal([['app', 'tail'], ''])
      expect(await (repl as any).complete('logs --app myapp -')).to.deep.equal([['t'], ''])
    })

    // oclif reads `--R` as the character alias `-R`, so the flag and its value are already given.
    it('leaves out a flag passed by its character alias as a long flag', async function () {
      expect(await (repl as any).complete('apps:create --R origin --')).to.deep.equal([['app'], ''])
    })

    it('offers nothing for a malformed line', async function () {
      expect(await (repl as any).complete('logs --app ${')).to.deep.equal([[], 'logs --app ${'])
    })

    it('offers nothing in MCP mode', async function () {
      repl = await withMcpMode(() => new HerokuRepl(config))
      expect(await (repl as any).complete('apps:')).to.deep.equal([[], 'apps:'])
    })
  })

  describe('readline interface creation', function () {
    it('should create readline interface with correct configuration', function () {
      stub(ReplStorage.prototype, 'fsExistsSync' as any).returns(false)
      stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).returns({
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
