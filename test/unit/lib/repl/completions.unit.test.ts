import {expect} from 'chai'
import * as readline from 'node:readline/promises'
import {PassThrough} from 'node:stream'

import {ReplCompleter} from '../../../../src/lib/repl/completions.js'

// Commands as they appear in the oclif manifest.
const commands = [
  {
    args: {name: {name: 'name'}},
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
]

// What the commands that completions run print with --json.
const apiResults: Record<string, unknown[]> = {
  apps: [{name: 'myapp'}, {name: 'alpha'}, {name: 'beta'}],
  teams: [{name: 'team-a'}],
}

describe('REPL completions', function () {
  let completer: ReplCompleter

  beforeEach(function () {
    const config = {
      commands,
      findCommand: (id: string) => commands.find(command => command.id === id),
      root: '/fake/root',
      async runCommand(id: string) {
        process.stdout.write(JSON.stringify(apiResults[id] ?? []))
      },
    } as any
    completer = new ReplCompleter(config)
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
    // Flag values, from the flag's options or from the API.
    ['apps:create --team team-a --region e', [['eu'], 'e']],
    ['apps:create --team team-a --region ', [['eu', 'us'], '']],
    ['apps:create --team ', [['team-a'], '']],
    ['apps:create --team team-a --app ', [['alpha', 'beta', 'myapp'], '']],
    ['apps:create --team team-a -a my', [['myapp'], 'my']],
    ['apps:create --team team-a --app=my', [['--app=myapp'], '--app=my']],
    // Args from the API. Otherwise, a hint that flags can follow.
    ['apps:open ', [['alpha', 'beta', 'myapp'], '']],
    ['apps:open b', [['beta'], 'b']],
    ['apps:open zz', [[], 'zz']],
    ['apps:create ', [['--'], '']],
    ['apps:create my', [['my --'], 'my']],
    // Nothing left to complete. After `--` there are no flags.
    ['apps:open beta ', [[], '']],
    ['apps:info --app myapp ', [[], '']],
    ['apps:create -- -', [[], '-']],
    // A malformed line offers nothing instead of throwing.
    ['apps:info ${', [[], '']],
  ]
  for (const [line, expected] of cases) {
    it(`completes ${JSON.stringify(line)}`, async function () {
      expect(await completer.complete(line)).to.deep.equal(expected)
    })
  }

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
      ['apps:create ', 'apps:create --'],
      ['apps:create my', 'apps:create my --'],
      ['apps:open b', 'apps:open beta'],
    ]
    for (const [line, after] of typed) {
      it(`turns ${JSON.stringify(line)} into ${JSON.stringify(after)}`, async function () {
        const input = new PassThrough()
        const output = new PassThrough().resume()
        let completed: Promise<unknown> | undefined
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
