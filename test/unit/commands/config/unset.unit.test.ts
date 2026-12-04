import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'
import tsheredoc from 'tsheredoc'

import {ConfigUnset} from '../../../../src/commands/config/unset.js'
import {configBefore, configRelease} from '../../../fixtures/config/fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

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

describe('config:unset', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    fakePlatform.configVar.infoForApp.resolves(configBefore)
    fakePlatform.release.list.resolves([configRelease])
  })

  afterEach(function () {
    sinon.restore()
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
    expect(fakePlatform.withHeaders.calledOnceWithExactly({Range: 'version ..; order=desc,max=1'})).to.equal(true)
    expect(fakePlatform.release.list.calledOnceWithExactly('myapp')).to.equal(true)
    sinon.assert.callOrder(fakePlatform.configVar.infoForApp, fakePlatform.configVar.update, fakePlatform.release.list)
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
    fakePlatform.configVar.update.resolves(configBefore)

    const {stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'MISSING'])

    expect(ansis.strip(stdout)).to.equal('No changes to MISSING, so no new release was created.\n')
    expect(stderr).to.include('done, no changes (still v10)')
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

  it('ends the action with ! when the release lookup fails', async function () {
    fakePlatform.configVar.update.resolves(withoutLang)
    fakePlatform.release.list.rejects(new Error('Release lookup failed'))

    const {error, stderr, stdout} = await runCommand(ConfigUnset, ['-amyapp', 'LANG'])

    expect(error?.message).to.include('Release lookup failed')
    expect(stderr).to.include('!')
    expect(stderr).not.to.include('done')
    expect(stdout).to.equal('')
  })

  it('errors without args', async function () {
    const {error} = await runCommand(ConfigUnset, ['-amyapp'])

    expect(error?.message).to.equal('Usage: heroku config:unset KEY1 [KEY2 ...]\nMust specify KEY to unset.')
  })

  describe('--json', function () {
    it('returns the config vars left on the app, and the release it created', async function () {
      fakePlatform.configVar.update.resolves(withoutLang)

      const {json} = await expectJsonSnapshot<{configVar: ConfigVar, release: Release}>(this, ConfigUnset, ['LANG', '--app', 'myapp'])

      expect(json.configVar).to.deep.equal(withoutLang)
      expect(json.configVar).to.not.have.property('LANG')
      expect(json.release.version).to.equal(10)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.configVar.update.rejects(new Error('Config unset failed'))

      await expectJsonError(ConfigUnset, ['LANG', '--app', 'myapp'], 'Config unset failed')
    })
  })
})
