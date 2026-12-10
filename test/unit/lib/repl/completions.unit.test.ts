import {expect} from 'chai'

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

  const cases: Array<[string, [string[], string | undefined]]> = [
    // Command names
    ['ap', [['apps:create', 'apps:info', 'apps:open'], 'ap']],
    // `set` names and values
    ['set ', [['addon', 'app', 'domain', 'dyno', 'org', 'pipeline', 'release', 'space', 'stack', 'team'], undefined]],
    ['set ap', [['app'], 'ap']],
    ['set app m', [['myapp'], 'm']],
    // Required flags come before args and optional flags.
    ['apps:create --', [['team'], '']],
    ['apps:create -', [['t'], '']],
    ['apps:create --r', [['region'], 'r']],
    ['apps:create -t team-a --', [['app', 'region', 'json'], '']],
    // Flag values, from the flag's options or from the API.
    ['apps:create --team team-a --region e', [['eu'], 'e']],
    ['apps:create --team team-a --region ', [['eu', 'us'], '--region']],
    ['apps:create --team team-a --app ', [['alpha', 'beta', 'myapp'], '--app']],
    ['apps:create --team team-a --app my', [['myapp'], 'my']],
    // Args, as a placeholder or from the API.
    ['apps:create ', [['<name>'], '']],
    ['apps:open ', [['alpha', 'beta', 'myapp'], '']],
    // A half-typed arg is completed. With no match there is no placeholder to replace it.
    ['apps:open b', [['beta'], 'b']],
    ['apps:open zz', [[], '']],
    ['apps:open beta ', [[], '']],
    ['apps:create my', [[' --'], '']],
    // Nothing left to complete.
    ['apps:info --app myapp ', [[], '']],
    // A malformed line offers nothing instead of throwing.
    ['apps:info ${', [[], 'apps:info ${']],
  ]
  for (const [line, expected] of cases) {
    it(`completes ${JSON.stringify(line)}`, async function () {
      expect(await completer.complete(line)).to.deep.equal(expected)
    })
  }
})
