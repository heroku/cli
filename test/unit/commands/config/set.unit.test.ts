import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {color} from '@heroku/heroku-cli-util'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'
import tsheredoc from 'tsheredoc'

import ConfigSet from '../../../../src/commands/config/set.js'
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

describe('config:set', function () {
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

  it('shows the change from the previous release to the new one', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})

    const {stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.equal(heredoc`
      === Changes from v9 to v10

      - RAILS_ENV=production
      + RAILS_ENV=staging

      Running dynos keep the v9 values until they restart on v10, which happens automatically.
    `)
    expect(stderr).to.include('Setting RAILS_ENV on ⬢ myapp')
    expect(stderr).to.include('done, v10')
    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {RAILS_ENV: 'staging'})).to.equal(true)
    expect(fakePlatform.withHeaders.calledOnceWithExactly({Range: 'version ..; order=desc,max=1'})).to.equal(true)
    expect(fakePlatform.release.list.calledOnceWithExactly('myapp')).to.equal(true)
  })

  it('reads the config vars before updating them', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})

    await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(fakePlatform.configVar.infoForApp.calledOnceWithExactly('myapp')).to.equal(true)
    sinon.assert.callOrder(fakePlatform.configVar.infoForApp, fakePlatform.configVar.update, fakePlatform.release.list)
  })

  it('lists only the keys it set, in the order given, marking new and unchanged ones', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, NEW_FLAG: 'on'})

    const {stdout} = await runCommand(ConfigSet, ['NEW_FLAG=on', 'LANG=en_US.UTF-8', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.equal(heredoc`
      === Changes from v9 to v10

      + NEW_FLAG=on
        LANG=en_US.UTF-8

      Running dynos keep the v9 values until they restart on v10, which happens automatically.
    `)
  })

  it('colors removed values red and new values green', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})

    const {stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'], undefined, {stripAnsi: false})

    expect(stdout).to.include(color.red('- RAILS_ENV=production'))
    expect(stdout).to.include(color.green('+ RAILS_ENV=staging'))
    expect(color.red('x')).to.not.equal('x')
  })

  it('quotes values as config --shell does, so a multi-line value stays on one line', async function () {
    const key = '-----BEGIN PRIVATE KEY-----\nMIIEvQ\n-----END PRIVATE KEY-----'
    fakePlatform.configVar.update.resolves({...configBefore, SSL_KEY: key})

    const {stdout} = await runCommand(ConfigSet, [`SSL_KEY=${key}`, '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.include(String.raw`+ SSL_KEY="-----BEGIN PRIVATE KEY-----\nMIIEvQ\n-----END PRIVATE KEY-----"`)
  })

  it('sets a config var with an "=" in it', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RACK_ENV: 'production=foo'})

    const {stdout} = await runCommand(ConfigSet, ['RACK_ENV=production=foo', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.include("+ RACK_ENV='production=foo'")
    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {RACK_ENV: 'production=foo'})).to.equal(true)
  })

  it('says the values take effect after the release phase when the release is pending', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
    fakePlatform.release.list.resolves([{...configRelease, status: 'pending'}])

    const {stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.include("Running dynos keep the v9 values until v10's release phase succeeds and they restart on v10.\n")
  })

  it('says no release was created when the values were already set', async function () {
    fakePlatform.configVar.update.resolves(configBefore)

    const {stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=production', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.equal('No changes to RAILS_ENV, so no new release was created.\n')
    expect(stdout).to.not.include('Running dynos')
    expect(stderr).to.include('done, no changes (still v10)')
  })

  it('ends the action with ! when reading the config vars fails, without updating them', async function () {
    fakePlatform.configVar.infoForApp.rejects(new Error('Config read failed'))

    const {error, stderr, stdout} = await runCommand(ConfigSet, ['RACK_ENV=production', '--app', 'myapp'])

    expect(error?.message).to.include('Config read failed')
    expect(stderr).to.include('!')
    expect(stdout).to.equal('')
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('ends the action with ! when the config update fails', async function () {
    fakePlatform.configVar.update.rejects(new Error('Config update failed'))

    const {error, stderr, stdout} = await runCommand(ConfigSet, ['RACK_ENV=production', '--app', 'myapp'])

    expect(error?.message).to.include('Config update failed')
    expect(stderr).to.include('!')
    expect(stderr).not.to.include('done')
    expect(stdout).to.equal('')
  })

  it('ends the action with ! when the release lookup fails', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RACK_ENV: 'production'})
    fakePlatform.release.list.rejects(new Error('Release lookup failed'))

    const {error, stderr, stdout} = await runCommand(ConfigSet, ['RACK_ENV=production', '--app', 'myapp'])

    expect(error?.message).to.include('Release lookup failed')
    expect(stderr).to.include('!')
    expect(stderr).not.to.include('done')
    expect(stdout).to.equal('')
  })

  it('errors without args', async function () {
    const {error} = await runCommand(ConfigSet, ['--app', 'myapp'])

    expect(error?.message).to.equal('Usage: heroku config:set KEY1=VALUE1 [KEY2=VALUE2 ...]\nMust specify KEY and VALUE to set.')
    expect(error?.oclif?.exit).to.equal(1)
  })

  it('errors with invalid args', async function () {
    const {error} = await runCommand(ConfigSet, ['--app', 'myapp', 'WRONG'])

    expect(ansis.strip(error?.message || '')).to.equal('WRONG is invalid. Must be in the format FOO=bar.')
    expect(error?.oclif?.exit).to.equal(1)
  })

  describe('--json', function () {
    it('returns every config var on the app after the update, and the release it created', async function () {
      fakePlatform.configVar.update.resolves({...configBefore, NEW_FLAG: 'on', RAILS_ENV: 'staging'})

      const {json} = await expectJsonSnapshot<{configVar: ConfigVar, release: Release}>(this, ConfigSet, ['RAILS_ENV=staging', 'NEW_FLAG=on', '--app', 'myapp'])

      expect(json.configVar).to.deep.equal({...configBefore, NEW_FLAG: 'on', RAILS_ENV: 'staging'})
      expect(json.release.version).to.equal(10)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.configVar.update.rejects(new Error('Config update failed'))

      await expectJsonError(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'], 'Config update failed')
    })
  })
})
