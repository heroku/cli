import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'
import tsheredoc from 'tsheredoc'

import {ConfigUnset} from '../../../../src/commands/config/unset.js'
import {configBefore, configRelease, previousRelease} from '../../../fixtures/config/fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'
import {setStdoutIsTTY} from '../../../helpers/stdout-tty.js'

const heredoc = tsheredoc

type FakePlatform = {
  configVar: {
    infoForApp: sinon.SinonStub
    update: sinon.SinonStub
  }
  release: {
    list: sinon.SinonStub
  }
  withHeaders: sinon.SinonStub
}

function buildFakePlatform(): FakePlatform {
  const platform: FakePlatform = {
    configVar: {
      infoForApp: sinon.stub(),
      update: sinon.stub(),
    },
    release: {
      list: sinon.stub(),
    },
    withHeaders: sinon.stub(),
  }
  platform.withHeaders.returns(platform)
  return platform
}

const withoutLang: ConfigVar = {DATABASE_URL: configBefore.DATABASE_URL, RAILS_ENV: configBefore.RAILS_ENV}

/**
 * Each run reads the newest release before the update and again after it, so odd calls return
 * `before` and even calls `after`. expectJsonSnapshot runs the command twice.
 */
function stubReleases(platform: FakePlatform, before: Release[], after: Release[]): void {
  const {list} = platform.release
  list.callsFake(async () => (list.callCount % 2 === 1 ? before : after))
}

describe('config:unset', function () {
  let fakePlatform: FakePlatform
  let restoreStdoutIsTTY: () => void

  beforeEach(function () {
    restoreStdoutIsTTY = setStdoutIsTTY(true)
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    fakePlatform.configVar.infoForApp.resolves(configBefore)
    stubReleases(fakePlatform, [previousRelease], [configRelease])
  })

  afterEach(function () {
    sinon.restore()
    restoreStdoutIsTTY()
  })

  it('removes 2 config vars and shows their previous values', async function () {
    fakePlatform.configVar.update.resolves({RAILS_ENV: configBefore.RAILS_ENV})

    const {stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'LANG', 'DATABASE_URL'])

    expect(ansis.strip(stdout)).to.equal(heredoc`
      === Changes from v9 to v10

      - LANG=en_US.UTF-8
      - DATABASE_URL='postgres://user:pass@ec2-1-2-3-4.compute-1.amazonaws.com:5432/d8abc'

      Running dynos keep the v9 values until they restart on v10, which happens automatically.
    `)
    expect(stderr).to.include('Unsetting LANG, DATABASE_URL on ⬢ myapp')
    expect(stderr).to.include('done, v10')
    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {
      DATABASE_URL: null,
      LANG: null,
    })).to.equal(true)
    expect(fakePlatform.withHeaders.calledTwice).to.equal(true)
    expect(fakePlatform.withHeaders.alwaysCalledWithExactly({Range: 'version ..; order=desc,max=1'})).to.equal(true)
    expect(fakePlatform.release.list.calledTwice).to.equal(true)
    expect(fakePlatform.release.list.alwaysCalledWithExactly('myapp')).to.equal(true)
    expect(fakePlatform.configVar.infoForApp.calledBefore(fakePlatform.configVar.update)).to.equal(true)
    expect(fakePlatform.release.list.firstCall.calledBefore(fakePlatform.configVar.update.firstCall)).to.equal(true)
    expect(fakePlatform.release.list.secondCall.calledAfter(fakePlatform.configVar.update.firstCall)).to.equal(true)
  })

  it('lists a key that wasn\'t set without a line, alongside one it removed', async function () {
    fakePlatform.configVar.update.resolves(withoutLang)

    const {stdout} = await runCommand(ConfigUnset, ['-amyapp', 'LANG', 'MISSING'])

    expect(ansis.strip(stdout)).to.equal(heredoc`
      === Changes from v9 to v10

      - LANG=en_US.UTF-8

      Running dynos keep the v9 values until they restart on v10, which happens automatically.
    `)
  })

  it('says no release was created when none of the keys were set', async function () {
    stubReleases(fakePlatform, [previousRelease], [previousRelease])
    fakePlatform.configVar.update.resolves(configBefore)

    const {stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'MISSING'])

    expect(ansis.strip(stdout)).to.equal('No changes to MISSING, so no new release was created.\n')
    expect(stderr).to.include('done, no changes (still v9)')
  })

  it('ends the action with ! when reading the config vars fails, without updating them', async function () {
    fakePlatform.configVar.infoForApp.rejects(new Error('Config read failed'))

    const {error, stderr} = await runCommand(ConfigUnset, ['-amyapp', 'LANG'])

    expect(error?.message).to.include('Config read failed')
    expect(stderr).to.include('!')
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('ends the action with ! when the config update fails', async function () {
    fakePlatform.configVar.update.rejects(new Error('Config unset failed'))

    const {error, stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'LANG'])

    expect(error?.message).to.include('Config unset failed')
    expect(stderr).to.include('!')
    expect(stderr).not.to.include('done')
    expect(stdout).to.equal('')
  })

  it('still reports the change when the release lookup after the update fails', async function () {
    fakePlatform.configVar.update.resolves(withoutLang)
    fakePlatform.release.list.onSecondCall().rejects(new Error('Release lookup failed'))

    const {error, stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'LANG'])

    expect(error).to.equal(undefined)
    expect(stderr).to.include('Unsetting LANG on ⬢ myapp... done\n')
    expect(ansis.strip(stdout)).to.equal(heredoc`
      === Changes

      - LANG=en_US.UTF-8

      Running dynos keep the v9 values until they restart on the new release, which happens automatically.
    `)
  })

  it('names each key once when it is given twice', async function () {
    fakePlatform.configVar.update.resolves(withoutLang)

    const {stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'LANG', 'LANG'])

    expect(stderr).to.include('Unsetting LANG on ⬢ myapp')
    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {LANG: null})).to.equal(true)
    expect(ansis.strip(stdout).match(/- LANG=/g)).to.have.length(1)
  })

  it('treats a key named after an Object.prototype member as unset', async function () {
    fakePlatform.configVar.update.resolves(configBefore)
    stubReleases(fakePlatform, [previousRelease], [previousRelease])

    const {stdout} = await runCommand(ConfigUnset, ['-amyapp', 'toString'])

    expect(ansis.strip(stdout)).to.equal('No changes to toString, so no new release was created.\n')
  })

  it('rejects --json with a value, without calling the API', async function () {
    const {error} = await runCommand(ConfigUnset, ['-amyapp', 'LANG', '--json=true'])

    expect(error?.message).to.equal("--json doesn't take a value. Use --json on its own.")
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('rejects --prompt with a value, without calling the API', async function () {
    const {error} = await runCommand(ConfigUnset, ['-amyapp', 'FOO', '--prompt=true'])

    expect(error?.message).to.equal("--prompt doesn't take a value. Use --prompt on its own.")
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('says no release was created when none of the keys were set, even if another release landed', async function () {
    fakePlatform.configVar.update.resolves(configBefore)

    const {stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'MISSING'])

    expect(stderr).to.include('done, no changes (still v10)')
    expect(ansis.strip(stdout)).to.equal('No changes to MISSING, so no new release was created.\n')
  })

  it('errors without args', async function () {
    const {error} = await runCommand(ConfigUnset, ['-amyapp'])

    expect(error?.message).to.contain('Missing 1 required arg:\nKEY')
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  describe('when the output isn\'t a terminal', function () {
    beforeEach(function () {
      setStdoutIsTTY(false)
    })

    it('shows only the names of the config vars it removed', async function () {
      fakePlatform.configVar.update.resolves({RAILS_ENV: configBefore.RAILS_ENV})

      const {stdout} = await runCommand(ConfigUnset, ['-amyapp', 'LANG', 'DATABASE_URL'])

      expect(ansis.strip(stdout)).to.equal(heredoc`
        === Changes from v9 to v10

        - LANG
        - DATABASE_URL

        Values aren't shown because the output isn't a terminal. Use --show-values to show them.
        Running dynos keep the v9 values until they restart on v10, which happens automatically.
      `)
    })

    it('shows the values with --show-values', async function () {
      fakePlatform.configVar.update.resolves({RAILS_ENV: configBefore.RAILS_ENV})

      const {stdout} = await runCommand(ConfigUnset, ['-amyapp', '--show-values', 'LANG'])

      expect(ansis.strip(stdout)).to.include('- LANG=en_US.UTF-8')
      expect(ansis.strip(stdout)).to.not.include("Values aren't shown")
    })
  })

  it('rejects --show-values with a value, without calling the API', async function () {
    const {error} = await runCommand(ConfigUnset, ['-amyapp', 'LANG', '--show-values=true'])

    expect(error?.message).to.equal("--show-values doesn't take a value. Use --show-values on its own.")
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  describe('--json', function () {
    it('returns the config vars left on the app, and the release it created', async function () {
      fakePlatform.configVar.update.resolves(withoutLang)

      const {json} = await expectJsonSnapshot<{configVar: ConfigVar, release: Release}>(this, ConfigUnset, ['LANG', '--app', 'myapp'])

      expect(json.configVar).to.deep.equal(withoutLang)
      expect(json.configVar).to.not.have.property('LANG')
      expect(json.release.version).to.equal(10)
    })

    it('omits release when none of the keys were set', async function () {
      fakePlatform.configVar.update.resolves(configBefore)
      stubReleases(fakePlatform, [previousRelease], [previousRelease])

      const {json} = await expectJsonSnapshot<{configVar: ConfigVar, release?: Release}>(this, ConfigUnset, ['MISSING', '--app', 'myapp'])

      expect(json).to.deep.equal({configVar: configBefore})
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.configVar.update.rejects(new Error('Config unset failed'))

      await expectJsonError(ConfigUnset, ['LANG', '--app', 'myapp'], 'Config unset failed')
    })
  })
})
