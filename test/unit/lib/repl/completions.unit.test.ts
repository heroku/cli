import {expect} from 'chai'
import * as readline from 'node:readline/promises'
import {PassThrough} from 'node:stream'

import {ReplCompleter} from '../../../../src/lib/repl/completions.js'

// Commands as they appear in the oclif manifest.
const commands = [
  {
    // As in the CLI, the new app's name is an arg named `app`.
    args: {app: {name: 'app'}},
    flags: {
      app: {char: 'a', name: 'app', type: 'option'},
      json: {char: 'j', name: 'json', type: 'boolean'},
      region: {name: 'region', options: ['eu', 'us'], type: 'option'},
      team: {
        char: 't', name: 'team', required: true, type: 'option',
      },
    },
    id: 'apps:create',
  },
  {
    args: {}, flags: {
      app: {
        char: 'a', name: 'app', required: true, type: 'option',
      },
    }, id: 'apps:info',
  },
  {args: {app: {name: 'app', required: true}}, flags: {}, id: 'apps:open'},
  {args: {}, flags: {}, id: 'ps'},
  {
    args: {dyno: {name: 'dyno'}}, flags: {app: {char: 'a', name: 'app', type: 'option'}}, id: 'ps:restart',
  },
  {
    args: {release: {name: 'release'}}, flags: {app: {char: 'a', name: 'app', type: 'option'}}, id: 'releases:info',
  },
  {
    args: {addon: {name: 'addon'}}, flags: {app: {char: 'a', name: 'app', type: 'option'}}, id: 'addons:info',
  },
  {
    args: {domain: {name: 'domain'}}, flags: {app: {char: 'a', name: 'app', type: 'option'}}, id: 'domains:info',
  },
  {
    args: {},
    flags: {
      app: {char: 'a', name: 'app', type: 'option'},
      'dyno-name': {aliases: ['dyno'], name: 'dyno-name', type: 'option'},
      remote: {
        char: 'r', charAliases: ['R'], name: 'remote', type: 'option',
      },
      tail: {char: 't', name: 'tail', type: 'boolean'},
    },
    id: 'logs',
  },
]

// What the commands that completions run print with --json, by the --app they are given.
const apiResults: Record<string, Record<string, unknown>> = {
  // addons prints a document with the add-ons and their attachments
  addons: {myapp: {addons: [{id: 'a-1', name: 'postgresql-cubic-12345'}], attachments: []}},
  apps: {'': [{name: 'myapp'}, {name: 'alpha'}, {name: 'beta'}]},
  domains: {myapp: [{hostname: 'www.example.com', id: 'd-1'}]},
  ps: {'': [{name: 'run.1'}], alpha: [{name: 'worker.1'}], myapp: [{name: 'web.1'}]},
  releases: {myapp: [{id: 'r-2', version: 2}, {id: 'r-1', version: 1}]},
  teams: {'': [{name: 'team-a'}]},
}

describe('REPL completions', function () {
  let completer: ReplCompleter
  let runs: string[]
  let setValues: Map<string, string>

  beforeEach(function () {
    runs = []
    setValues = new Map()
    const config = {
      commands,
      findCommand: (id: string) => commands.find(command => command.id === id),
      root: '/fake/root',
      async runCommand(id: string, argv: string[]) {
        runs.push([id, ...argv].join(' '))
        const app = argv.includes('--app') ? argv[argv.indexOf('--app') + 1] : ''
        process.stdout.write(JSON.stringify(apiResults[id]?.[app] ?? []))
      },
    } as any
    completer = new ReplCompleter(config, setValues)
  })

  const cases: Array<[string, [string[], string]]> = [
    // Command names
    ['ap', [['apps:create', 'apps:info', 'apps:open'], 'ap']],
    // `set` names and values
    ['set ', [['addon', 'app', 'domain', 'dyno', 'org', 'pipeline', 'release', 'space', 'stack', 'team'], '']],
    ['set ap', [['app'], 'ap']],
    ['set app m', [['myapp'], 'm']],
    // Flags not given yet: required, then taking a value, then boolean.
    ['apps:create --', [['--team', '--app', '--region', '--json'], '--']],
    ['apps:create -', [['--team', '--app', '--region', '--json', '-t', '-a', '-j'], '-']],
    ['apps:create --r', [['--region'], '--r']],
    ['apps:create -t team-a --', [['--app', '--region', '--json'], '--']],
    // A flag given by its alias, or by its character alias written as a long flag (oclif reads
    // `--R` as `-R`), is left out too, and its value isn't read as an arg.
    ['logs --dyno web.1 --', [['--app', '--remote', '--tail'], '--']],
    ['logs --R origin --', [['--app', '--dyno-name', '--tail'], '--']],
    ['logs --app myapp -', [['--dyno-name', '--remote', '--tail', '-r', '-t'], '-']],
    // Flag values, from the flag's options or from the API.
    ['apps:create --team team-a --region e', [['eu'], 'e']],
    ['apps:create --team team-a --region ', [['eu', 'us'], '']],
    ['apps:create --team ', [['team-a'], '']],
    ['apps:create --team team-a --app ', [['alpha', 'beta', 'myapp'], '']],
    ['apps:create --team team-a -a my', [['myapp'], 'my']],
    ['apps:create --team team-a --app=my', [['--app=myapp'], '--app=my']],
    // Args from the API, for the app on the line when they belong to one.
    ['apps:open ', [['alpha', 'beta', 'myapp'], '']],
    ['apps:open b', [['beta'], 'b']],
    ['apps:open zz', [[], 'zz']],
    ['ps:restart --app myapp ', [['web.1'], '']],
    ['ps:restart -a alpha w', [['worker.1'], 'w']],
    ['ps:restart ', [['run.1'], '']],
    // Releases by version, as `heroku releases` shows them, and domains by hostname.
    ['releases:info -a myapp ', [['v1', 'v2'], '']],
    ['domains:info -a myapp w', [['www.example.com'], 'w']],
    // Add-ons from the document addons prints
    ['addons:info -a myapp ', [['postgresql-cubic-12345'], '']],
    // The name of something new isn't completed with the existing ones.
    ['apps:create ', [[], '']],
    ['apps:create my', [[], 'my']],
    // Nothing left to complete. After `--` there are no flags.
    ['apps:open beta ', [[], '']],
    ['apps:info --app myapp ', [[], '']],
    ['apps:create -- -', [[], '-']],
    // Shell syntax the REPL won't run, and a malformed line, offer nothing instead of throwing.
    ['apps:open al be*', [[], '']],
    ['apps:info ; ap', [[], '']],
    ['apps:info ${', [[], '']],
  ]
  for (const [line, expected] of cases) {
    it(`completes ${JSON.stringify(line)}`, async function () {
      expect(await completer.complete(line)).to.deep.equal(expected)
    })
  }

  it('lists names that belong to an app for the app given with set, unless the line has one', async function () {
    setValues.set('app', 'alpha')
    expect(await completer.complete('ps:restart ')).to.deep.equal([['worker.1'], ''])
    expect(await completer.complete('set dyno ')).to.deep.equal([['worker.1'], ''])
    expect(await completer.complete('ps:restart --app myapp ')).to.deep.equal([['web.1'], ''])
  })

  it('fetches the names once for each app, even when there are none', async function () {
    await completer.complete('ps:restart -a myapp ')
    await completer.complete('ps:restart -a myapp w')
    await completer.complete('ps:restart -a empty-app ')
    await completer.complete('ps:restart -a empty-app ')
    await completer.complete('apps:open ')
    await completer.complete('apps:open --app myapp ')
    expect(runs).to.deep.equal(['ps --json --app myapp', 'ps --json --app empty-app', 'apps --all --json'])
  })

  describe('running commands for values', function () {
    const sleep = (ms: number) => new Promise(resolve => {
      setTimeout(resolve, ms)
    })
    const realWrite = process.stdout.write

    // A completer whose commands are run by `run`, with a 30ms timeout.
    function completerRunning(run: (id: string) => Promise<void>) {
      const config = {
        commands,
        findCommand: (id: string) => commands.find(command => command.id === id),
        async runCommand(id: string) {
          runs.push(id)
          await run(id)
        },
      } as any
      return new ReplCompleter(config, setValues, 30)
    }

    afterEach(function () {
      process.stdout.write = realWrite
    })

    it('gives overlapping completions their own output and puts stdout back', async function () {
      // `apps` starts first and finishes first, which left the second completion's capture in
      // place of stdout when each call saved and restored stdout's write on its own.
      const overlapping = completerRunning(async id => {
        await sleep(id === 'apps' ? 5 : 15)
        process.stdout.write(JSON.stringify(apiResults[id][''] ?? []))
      })
      const [apps, teams] = await Promise.all([
        overlapping.complete('apps:open '),
        overlapping.complete('apps:create --team '),
      ])
      expect(apps).to.deep.equal([['alpha', 'beta', 'myapp'], ''])
      expect(teams).to.deep.equal([['team-a'], ''])
      expect(process.stdout.write).to.equal(realWrite)
    })

    it('runs a command once for completions waiting on the same names', async function () {
      const shared = completerRunning(async id => {
        await sleep(5)
        process.stdout.write(JSON.stringify(apiResults[id]['']))
      })
      const results = await Promise.all([shared.complete('apps:open '), shared.complete('apps:open b')])
      expect(results).to.deep.equal([[['alpha', 'beta', 'myapp'], ''], [['beta'], 'b']])
      expect(runs).to.deep.equal(['apps'])
    })

    it('stops waiting for a command after the timeout, and passes other output through meanwhile', async function () {
      const written: string[] = []
      process.stdout.write = (chunk => {
        written.push(String(chunk))
        return true
      }) as typeof process.stdout.write
      let finish = () => {}
      const stalled = completerRunning(async () => {
        await new Promise<void>(resolve => {
          finish = resolve
        })
        process.stdout.write('[{"name":"late"}]')
      })

      expect(await stalled.complete('apps:open ')).to.deep.equal([[], ''])
      // The command is still running. The REPL's own output reaches stdout.
      process.stdout.write('heroku > ')
      expect(written).to.deep.equal(['heroku > '])

      // When it finishes, its output is kept for the next tab rather than printed, and the
      // command isn't run again.
      finish()
      await sleep(0)
      expect(written).to.deep.equal(['heroku > '])
      process.stdout.write = realWrite
      expect(await stalled.complete('apps:open ')).to.deep.equal([['late'], ''])
      expect(runs).to.deep.equal(['apps'])
    })

    it('runs a command again after it fails', async function () {
      let calls = 0
      const flaky = completerRunning(async id => {
        if (calls++ === 0) {
          throw new Error('Request timed out')
        }

        process.stdout.write(JSON.stringify(apiResults[id]['']))
      })
      expect(await flaky.complete('apps:open ')).to.deep.equal([[], ''])
      expect(await flaky.complete('apps:open ')).to.deep.equal([['alpha', 'beta', 'myapp'], ''])
      expect(runs).to.deep.equal(['apps', 'apps'])
      expect(process.stdout.write).to.equal(realWrite)
    })
  })

  // Readline puts the matches' common prefix in place of the returned word. A result that didn't
  // fit the line changed it (`--app <tab>` became `-myapp`) or crashed the REPL (`set <tab>`).
  describe('applied by readline', function () {
    const typed: Array<[string, string]> = [
      ['set ', 'set '],
      ['set app ', 'set app '],
      ['apps:create --team ', 'apps:create --team team-a'],
      ['apps:create --team team-a --app m', 'apps:create --team team-a --app myapp'],
      ['apps:create --team team-a --app=m', 'apps:create --team team-a --app=myapp'],
      ['apps:create --r', 'apps:create --region'],
      ['apps:create my', 'apps:create my'],
      ['apps:open al be*', 'apps:open al be*'],
      ['apps:open b', 'apps:open beta'],
    ]
    for (const [line, after] of typed) {
      it(`turns ${JSON.stringify(line)} into ${JSON.stringify(after)}`, async function () {
        const input = new PassThrough()
        const output = new PassThrough().resume()
        let completed: Promise<[string[], string]> | undefined
        // Readline throws in a callback, outside the test, so catch it here.
        const errors: unknown[] = []
        const onError = (error: unknown) => errors.push(error)
        process.on('uncaughtException', onError)
        process.on('unhandledRejection', onError)
        const rl = readline.createInterface({
          completer(text: string) {
            completed = completer.complete(text)
            return completed
          },
          input,
          output,
          terminal: true,
        })
        try {
          input.write(line + '\t')
          expect(completed, 'the completer should run').to.not.equal(undefined)
          await completed
          // Readline applies the result in its own callback on the same promise.
          await new Promise(resolve => {
            setImmediate(resolve)
          })
          expect(errors).to.deep.equal([])
          expect(rl.line).to.equal(after)
        } finally {
          process.off('uncaughtException', onError)
          process.off('unhandledRejection', onError)
          rl.close()
        }
      })
    }
  })
})
