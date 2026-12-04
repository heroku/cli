import type {ConfigVar} from '@heroku/types/3.sdk'

import {captureOutput, runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import {ConfigGet} from '../../../../src/commands/config/get.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'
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

describe('config', function () {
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

  it('--shell', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', '-s', 'RACK_ENV'])

    expect(stdout).to.equal('RACK_ENV=production\n')
  })

  it('missing', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigGet, ['--app=myapp', 'MISSING'])

    expect(stdout).to.equal('\n')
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

    // Asserted via runCommand: oclif's parse-error document under --json serializes the whole
    // parse context (including Config), which isn't a useful thing to pin here.
    it('rejects --shell with --json', async function () {
      const {error} = await runCommand(ConfigGet, ['--app=myapp', '--shell', '--json', 'RACK_ENV'])

      expect(ansis.strip(error?.message ?? '')).to.contain('--json=true cannot also be provided when using --shell')
      expect(fakePlatform.configVar.infoForApp.called).to.equal(false)
    })
  })
})
