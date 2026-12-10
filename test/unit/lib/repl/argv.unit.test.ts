// cspell:ignore jtax
import {Args, Flags, Parser} from '@oclif/core'
import {expect} from 'chai'

import {parseLine, scanArgs} from '../../../../src/lib/repl/argv.js'

describe('REPL argv', function () {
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
      // Shell syntax inside single quotes is literal, which is how the MCP server sends every value.
      ["pg:psql --app=myapp --command='SELECT * FROM t; -- $HOME # x | y'", ['pg:psql', '--app=myapp', '--command=SELECT * FROM t; -- $HOME # x | y']],
      ["ps:restart --app=myapp -- 'web.*'", ['ps:restart', '--app=myapp', '--', 'web.*']],
      // A `$` with no name after it is not a variable.
      ['config:set --app=myapp -- PRICE=5$', ['config:set', '--app=myapp', '--', 'PRICE=5$']],
    ]
    for (const [input, argv] of cases) {
      it(`keeps ${input} as typed`, function () {
        expect(parseLine(input)).to.deep.equal(argv)
      })
    }

    // shell-quote would drop or expand each of these. `ps:restart web.*` would restart every dyno.
    const refused: Array<[string, string]> = [
      ['ps:restart --app=myapp web.*', '"web.*" is a glob'],
      [String.raw`ps:restart --app=myapp web.\*`, 'is a glob'],
      ['apps:info --app myapp ; apps:destroy', '";" is an operator'],
      ['apps:info --app myapp | cat', '"|" is an operator'],
      ['apps:info --app myapp > out.txt', '">" is an operator'],
      ['apps:info --app myapp # note', '"#" starts a comment'],
      ['apps:info --app $APP', '"$APP" is a variable'],
      ['apps:info --app "$APP"', '"$APP" is a variable'],
    ]
    for (const [input, reason] of refused) {
      it(`refuses ${input}`, function () {
        expect(() => parseLine(input)).to.throw(reason)
      })
    }

    it('throws on a malformed ${', function () {
      expect(() => parseLine('apps:info --app ${')).to.throw()
    })
  })

  describe('scanArgs', function () {
    const flags = {
      app: {char: 'a', type: 'option'},
      description: {type: 'option'},
      'dyno-name': {aliases: ['dyno'], type: 'option'},
      json: {char: 'j', type: 'boolean'},
      permissions: {multiple: true, type: 'option'},
      prompt: {allowNo: true, type: 'boolean'},
      remote: {char: 'r', charAliases: ['R'], type: 'option'},
      tags: {multiple: true, multipleNonGreedy: true, type: 'option'},
      tail: {char: 't', type: 'boolean'},
    }

    it('finds long flags with and without =', function () {
      expect(scanArgs(['--app', 'x', '--description=y', 'pos'], flags))
        .to.deep.equal({
          args: ['pos'], end: 4, flags: ['app', 'description'], values: {app: 'x', description: 'y'},
        })
    })

    it('resolves aliases, character aliases and --no-', function () {
      expect(scanArgs(['--dyno', 'web.1', '-R', 'origin', '--no-prompt'], flags).flags)
        .to.deep.equal(['dyno-name', 'remote', 'prompt'])
    })

    it('resolves a character alias written as a long flag, and skips its value', function () {
      expect(scanArgs(['--R', 'origin', 'pos'], flags))
        .to.deep.equal({
          args: ['pos'], end: 3, flags: ['remote'], values: {remote: 'origin'},
        })
    })

    it('does not resolve --no- for a flag without allowNo', function () {
      expect(scanArgs(['--no-json'], flags).flags).to.deep.equal(['no-json'])
    })

    it('reads bundled short flags', function () {
      expect(scanArgs(['-ta', 'x', 'pos'], flags)).to.deep.equal({
        args: ['pos'], end: 3, flags: ['tail', 'app'], values: {app: 'x'},
      })
      expect(scanArgs(['-jtax', 'pos'], flags)).to.deep.equal({
        args: ['pos'], end: 2, flags: ['json', 'tail', 'app'], values: {app: 'x'},
      })
      expect(scanArgs(['-a=x', 'pos'], flags)).to.deep.equal({
        args: ['pos'], end: 2, flags: ['app'], values: {app: 'x'},
      })
    })

    it('keeps the last value of each flag, and an empty value given with =', function () {
      expect(scanArgs(['-a', 'x', '--app', 'y'], flags).values).to.deep.equal({app: 'y'})
      expect(scanArgs(['--description=', 'pos'], flags)).to.deep.equal({
        args: ['pos'], end: 2, flags: ['description'], values: {description: ''},
      })
    })

    // oclif reads the next word as the value too, unless it is one of the command's flags. Then it
    // reports a missing value, so the line never runs.
    it('reads the word after an option flag as its value, as oclif does', async function () {
      expect(scanArgs(['--description', '-z', 'pos'], flags)).to.deep.equal({
        args: ['pos'], end: 3, flags: ['description'], values: {description: '-z'},
      })

      const command = {
        args: {pos: Args.string()},
        flags: {app: Flags.string({char: 'a'}), description: Flags.string()},
      }
      const parsed = await Parser.parse(['--description', '-z', 'pos'], command)
      expect(parsed.flags).to.deep.equal({description: '-z'})
      expect(parsed.args).to.deep.equal({pos: 'pos'})

      let error: unknown
      try {
        await Parser.parse(['--description', '-a', 'pos'], command)
      } catch (error_) {
        error = error_
      }

      expect(String(error)).to.include('Flag --description expects a value')
    })

    it('stops at -- and reports where it is', function () {
      expect(scanArgs(['--app', 'x', '--', '--remote', 'y'], flags))
        .to.deep.equal({
          args: ['--remote', 'y'], end: 2, flags: ['app'], values: {app: 'x'},
        })
    })

    it('gives later words to a greedy multiple flag, but not to a non-greedy one', function () {
      expect(scanArgs(['--permissions', 'view', 'deploy'], flags).args).to.deep.equal([])
      expect(scanArgs(['--permissions', 'view', '--app', 'x', 'pos'], flags).args).to.deep.equal(['pos'])
      expect(scanArgs(['--tags', 'a', 'pos'], flags).args).to.deep.equal(['pos'])
    })

    it('reports the option flag that would take the next word', function () {
      expect(scanArgs(['--app'], flags).pending).to.equal('app')
      expect(scanArgs(['-ja'], flags).pending).to.equal('app')
      expect(scanArgs(['--dyno'], flags).pending).to.equal('dyno-name')
      expect(scanArgs(['--permissions', 'view'], flags).pending).to.equal('permissions')
      expect(scanArgs(['--app', 'x'], flags)).to.not.have.property('pending')
      expect(scanArgs(['--app=x', '--json', '-ax'], flags)).to.not.have.property('pending')
      expect(scanArgs(['--tags', 'a'], flags)).to.not.have.property('pending')
    })

    it('lists unknown flags as typed', function () {
      expect(scanArgs(['--nope', '-z', 'pos'], flags)).to.deep.equal({
        args: ['pos'], end: 3, flags: ['nope', 'z'], values: {},
      })
    })

    it('treats a negative number as a positional unless it is a flag character', function () {
      expect(scanArgs(['-1', '-'], flags)).to.deep.equal({
        args: ['-1', '-'], end: 2, flags: [], values: {},
      })
    })
  })
})
