import type {ConfigVar} from '@heroku/types/3.sdk'

import {captureOutput, runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import {ConfigIndex} from '../../../../src/commands/config/index.js'
import {configBefore} from '../../../fixtures/config/fixtures.js'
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

    const {stdout} = await runCommand(ConfigIndex, ['--app=myapp'])

    expect(stdout).to.equal('=== ⬢ myapp Config Vars\n\nLANG:     en_US.UTF-8\nRACK_ENV: production\n')
    expect(fakePlatform.configVar.infoForApp.calledOnceWithExactly('myapp')).to.equal(true)
  })

  it('--shell', async function () {
    fakePlatform.configVar.infoForApp.resolves({LANG: 'en_US.UTF-8', RACK_ENV: 'production'})

    const {stdout} = await runCommand(ConfigIndex, ['--app=myapp', '-s'])

    expect(stdout).to.equal(`LANG=en_US.UTF-8
RACK_ENV=production
`)
  })

  it('escapes control characters in the values it shows', async function () {
    fakePlatform.configVar.infoForApp.resolves({BANNER: '\u001B[2Jhi'})

    const {stdout} = await runCommand(ConfigIndex, ['--app=myapp'], undefined, {stripAnsi: false})

    expect(stdout).to.include(String.raw`\u001b[2Jhi`)
    expect(stdout).to.not.include('\u001B[2J')
  })

  it('prints --shell lines for names a shell can\'t set, and warns about them', async function () {
    fakePlatform.configVar.infoForApp.resolves({'1ST': 'a', FOO: 'b', 'MY-VAR': 'c'})

    const {stderr, stdout} = await runCommand(ConfigIndex, ['--app=myapp', '--shell'])

    expect(stdout).to.equal('1ST=a\nFOO=b\nMY-VAR=c\n')
    expect(ansis.strip(stderr)).to.include("1ST, MY-VAR aren't valid shell variable names.")
  })

  it('keeps control characters in --shell values', async function () {
    fakePlatform.configVar.infoForApp.resolves({TAB: 'a\u001Bb'})

    const {stderr, stdout} = await runCommand(ConfigIndex, ['--app=myapp', '--shell'], undefined, {stripAnsi: false})

    expect(stdout).to.equal('TAB=a\u001Bb\n')
    expect(stderr).to.equal('')
  })

  it('no longer accepts -j', async function () {
    const {error} = await runCommand(ConfigIndex, ['--app=myapp', '-j'])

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
      const cmd = new ConfigIndex(['--app=myapp', '--shell'], await getConfig()) as unknown as {_run(): Promise<unknown>}

      const {stdout} = await captureOutput(async () => {
        await cmd._run()
      })

      expect(stdout).to.equal('LANG=en_US.UTF-8\nRACK_ENV=production\n')
    })
  })

  describe('--json', function () {
    it('returns the app\'s config vars', async function () {
      fakePlatform.configVar.infoForApp.resolves(configBefore)

      const {json} = await expectJsonSnapshot<ConfigVar>(this, ConfigIndex, ['--app=myapp'])

      expect(json).to.deep.equal(configBefore)
    })

    it('returns {} when the app has no config vars', async function () {
      fakePlatform.configVar.infoForApp.resolves({})

      await expectJsonSnapshot<ConfigVar>(this, ConfigIndex, ['--app=myapp'])
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.configVar.infoForApp.rejects(new Error('Couldn\'t find that app.'))

      await expectJsonError(ConfigIndex, ['--app=myapp'], 'Couldn\'t find that app.')
    })

    it('rejects --shell with --json as a JSON error document', async function () {
      const {exitCode, json} = await runCommandJson<{error: {message: string}}>(ConfigIndex, ['--app=myapp', '--shell'])

      expect(ansis.strip(json.error.message)).to.contain('--json=true cannot also be provided when using --shell')
      expect(exitCode).to.equal(2)
      expect(fakePlatform.configVar.infoForApp.called).to.equal(false)
    })
  })
})
