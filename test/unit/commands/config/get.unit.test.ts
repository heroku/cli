import type {ConfigVar} from '@heroku/types/3.sdk'

import {captureOutput, runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import {ConfigGet} from '../../../../src/commands/config/get.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'
import {getConfig} from '../../../helpers/test-instances.js'

type FakePlatform = {
  configVar: {
    infoForApp: sinon.SinonStub
  }
}

function buildFakePlatform(): FakePlatform {
  return {
    configVar: {
      infoForApp: sinon.stub(),
    },
  }
}

describe('config:get', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('shows config vars', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', 'RACK_ENV'])

    expect(stdout).to.equal('production\n')
    expect(fakePlatform.configVar.infoForApp.calledOnceWithExactly('myapp')).to.equal(true)
  })

  it('prints one line per key, in the order given, with an empty line for a key that isn\'t set', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', 'RACK_ENV', 'MISSING', 'LANG'])

    expect(stdout).to.equal('production\n\nen_US.UTF-8\n')
    expect(fakePlatform.configVar.infoForApp.calledOnceWithExactly('myapp')).to.equal(true)
  })

  it('--shell', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', '-s', 'RACK_ENV'])

    expect(stdout).to.equal('RACK_ENV=production\n')
  })

  it('--shell with several keys', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', '-s', 'LANG', 'RACK_ENV'])

    expect(stdout).to.equal('LANG=en_US.UTF-8\nRACK_ENV=production\n')
  })

  it('missing', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', 'MISSING'])

    expect(stdout).to.equal('\n')
  })

  it('prints a value exactly as it is set, control characters and all', async function () {
    fakePlatform.configVar.infoForApp.resolves({BANNER: '\u001B[2Jhi'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', 'BANNER'], undefined, {stripAnsi: false})

    expect(stdout).to.equal('\u001B[2Jhi\n')
  })

  it('warns when a --shell name can\'t be set by a shell', async function () {
    fakePlatform.configVar.infoForApp.resolves({'MY-VAR': 'c'})

    const {stderr, stdout} = await runCommand(ConfigGet, ['--app=myapp', '--shell', 'MY-VAR'])

    expect(stdout).to.equal('MY-VAR=c\n')
    expect(ansis.strip(stderr)).to.include("MY-VAR isn't a valid shell variable name.")
  })

  it('doesn\'t warn about names without --shell', async function () {
    fakePlatform.configVar.infoForApp.resolves({'MY-VAR': 'c'})

    const {stderr} = await runCommand(ConfigGet, ['--app=myapp', 'MY-VAR'])

    expect(stderr).to.equal('')
  })

  it('no longer accepts -j', async function () {
    const {error} = await runCommand(ConfigGet, ['--app=myapp', '-j', 'RACK_ENV'])

    expect(error?.message).to.contain('Nonexistent flag: -j')
  })

  context('with --shell and HEROKU_CONTENT_TYPE=json', function () {
    let previous: string | undefined

    beforeEach(function () {
      previous = process.env.HEROKU_CONTENT_TYPE
      process.env.HEROKU_CONTENT_TYPE = 'json'
    })

    afterEach(function () {
      if (previous === undefined) delete process.env.HEROKU_CONTENT_TYPE
      else process.env.HEROKU_CONTENT_TYPE = previous
    })

    it('prints shell lines, not JSON', async function () {
      fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})
      const cmd = new ConfigGet(['--app=myapp', '--shell', 'RACK_ENV'], await getConfig()) as unknown as {_run(): Promise<unknown>}

      const {stdout} = await captureOutput(async () => {
        await cmd._run()
      })

      expect(stdout).to.equal('RACK_ENV=production\n')
    })
  })

  it('prints an empty line for a key named after an Object.prototype member', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', 'constructor'])

    expect(stdout).to.equal('\n')
  })

  it('prints an empty value in --shell format for a key that isn\'t set', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', '--shell', 'constructor'])

    expect(stdout).to.equal('constructor=\n')
  })

  for (const flag of ['--json=true', '--shell=true', '--prompt=true']) {
    it(`rejects ${flag}, without calling the API`, async function () {
      const name = flag.slice(2, flag.indexOf('='))
      const {error} = await runCommand(ConfigGet, ['--app=myapp', 'RACK_ENV', flag])

      expect(error?.message).to.equal(`--${name} doesn't take a value. Use --${name} on its own.`)
      expect(error?.oclif?.exit).to.equal(2)
      expect(fakePlatform.configVar.infoForApp.called).to.equal(false)
    })
  }

  describe('--json', function () {
    it('returns the requested config var', async function () {
      fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

      const {json} = await expectJsonSnapshot<ConfigVar>(this, ConfigGet, ['--app=myapp', 'RACK_ENV'])

      expect(json).to.deep.equal({RACK_ENV: 'production'})
    })

    it('returns the requested config vars, keeping empty values and omitting ones that aren\'t set', async function () {
      fakePlatform.configVar.infoForApp.resolves({EMPTY_VAR: '', LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

      const {json} = await expectJsonSnapshot<ConfigVar>(this, ConfigGet, ['--app=myapp', 'MISSING', 'EMPTY_VAR', 'RACK_ENV'])

      expect(json).to.deep.equal({EMPTY_VAR: '', RACK_ENV: 'production'})
    })

    it('returns {} when none of the requested config vars are set', async function () {
      fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8'})

      await expectJsonSnapshot<ConfigVar>(this, ConfigGet, ['--app=myapp', 'MISSING'])
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.configVar.infoForApp.rejects(new Error('Couldn\'t find that app.'))

      await expectJsonError(ConfigGet, ['--app=myapp', 'RACK_ENV'], 'Couldn\'t find that app.')
    })

    it('rejects --shell with --json as a JSON error document', async function () {
      const {exitCode, json} = await runCommandJson<{error: {message: string}}>(ConfigGet, ['--app=myapp', '--shell', 'RACK_ENV'])

      expect(ansis.strip(json.error.message)).to.contain('--json=true cannot also be provided when using --shell')
      expect(exitCode).to.equal(2)
      expect(fakePlatform.configVar.infoForApp.called).to.equal(false)
    })
  })
})
