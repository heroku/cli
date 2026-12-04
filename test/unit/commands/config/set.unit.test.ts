import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {color} from '@heroku/heroku-cli-util'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'
import tsheredoc from 'tsheredoc'

import ConfigSet from '../../../../src/commands/config/set.js'
import {configBefore, configRelease, previousRelease} from '../../../fixtures/config/fixtures.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'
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

/**
 * Each run reads the newest release before the update and again after it, so odd calls return
 * `before` and even calls `after`. expectJsonSnapshot runs the command twice.
 */
function stubReleases(platform: FakePlatform, before: Release[], after: Release[]): void {
  const {list} = platform.release
  list.callsFake(async () => (list.callCount % 2 === 1 ? before : after))
}

describe('config:set', function () {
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
    expect(fakePlatform.withHeaders.calledTwice).to.equal(true)
    expect(fakePlatform.withHeaders.alwaysCalledWithExactly({Range: 'version ..; order=desc,max=1'})).to.equal(true)
    expect(fakePlatform.release.list.calledTwice).to.equal(true)
    expect(fakePlatform.release.list.alwaysCalledWithExactly('myapp')).to.equal(true)
  })

  it('reads the config vars before updating them', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})

    await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(fakePlatform.configVar.infoForApp.calledOnceWithExactly('myapp')).to.equal(true)
    expect(fakePlatform.configVar.infoForApp.calledBefore(fakePlatform.configVar.update)).to.equal(true)
    expect(fakePlatform.release.list.firstCall.calledBefore(fakePlatform.configVar.update.firstCall)).to.equal(true)
    expect(fakePlatform.release.list.secondCall.calledAfter(fakePlatform.configVar.update.firstCall)).to.equal(true)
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

  it('escapes control characters in the values it shows', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, BANNER: '\u001B[2Jhi'})

    const {stdout} = await runCommand(ConfigSet, ['BANNER=\u001B[2Jhi', '--app', 'myapp'], undefined, {stripAnsi: false})

    expect(stdout).to.include(String.raw`+ BANNER='\u001b[2Jhi'`)
    expect(stdout).to.not.include('\u001B[2J')
    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {BANNER: '\u001B[2Jhi'})).to.equal(true)
  })

  it('sets a config var with an "=" in it', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RACK_ENV: 'production=foo'})

    const {stdout} = await runCommand(ConfigSet, ['RACK_ENV=production=foo', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.include("+ RACK_ENV='production=foo'")
    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {RACK_ENV: 'production=foo'})).to.equal(true)
  })

  it('says the values take effect after the release phase when the release is pending', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
    fakePlatform.release.list.onSecondCall().resolves([{...configRelease, status: 'pending'}])

    const {stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.include("v10's release phase is still running. Running dynos keep the v9 values until it succeeds and they restart on v10.\n")
  })

  it('says no release was created when the values were already set', async function () {
    stubReleases(fakePlatform, [previousRelease], [previousRelease])
    fakePlatform.configVar.update.resolves(configBefore)

    const {stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=production', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.equal('No changes to RAILS_ENV, so no new release was created.\n')
    expect(stdout).to.not.include('Running dynos')
    expect(stderr).to.include('done, no changes (still v9)')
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

  it('still reports the change when the release lookup after the update fails', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
    fakePlatform.release.list.onSecondCall().rejects(new Error('Release lookup failed'))

    const {error, stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(error).to.equal(undefined)
    expect(stderr).to.include('Setting RAILS_ENV on ⬢ myapp... done\n')
    expect(ansis.strip(stdout)).to.equal(heredoc`
      === Changes

      - RAILS_ENV=production
      + RAILS_ENV=staging

      Running dynos keep the v9 values until they restart on the new release, which happens automatically.
    `)
  })

  it('still reports the change when the app has no releases to read', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
    fakePlatform.release.list.onFirstCall().resolves([])
    fakePlatform.release.list.onSecondCall().resolves([])

    const {error, stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(error).to.equal(undefined)
    expect(stderr).to.include('done\n')
    expect(ansis.strip(stdout)).to.include('Running dynos keep the previous values until they restart on the new release')
  })

  it('leaves out the release when the lookup before the update fails', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
    fakePlatform.release.list.onFirstCall().rejects(new Error('Release lookup failed'))

    const {stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    // Without the release before the update, the newest release after it could be someone else's.
    expect(stderr).to.include('Setting RAILS_ENV on ⬢ myapp... done\n')
    expect(ansis.strip(stdout)).to.equal(heredoc`
      === Changes

      - RAILS_ENV=production
      + RAILS_ENV=staging

      Running dynos keep the previous values until they restart on the new release, which happens automatically.
    `)
  })

  it('leaves out the release when another release landed while the command ran', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
    stubReleases(fakePlatform, [previousRelease], [{...configRelease, version: 11}])

    const {stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(stderr).to.include('Setting RAILS_ENV on ⬢ myapp... done\n')
    expect(ansis.strip(stdout)).to.include('=== Changes\n\n- RAILS_ENV=production\n+ RAILS_ENV=staging\n')
    expect(ansis.strip(stdout)).to.include('Running dynos keep the previous values until they restart on the new release')
  })

  it('says no release was created when the values were already set, even if another release landed', async function () {
    // Someone else's deploy or config change created v10 while the command ran.
    fakePlatform.configVar.update.resolves(configBefore)

    const {stderr, stdout} = await runCommand(ConfigSet, ['RAILS_ENV=production', '--app', 'myapp'])

    expect(stderr).to.include('done, no changes (still v10)')
    expect(ansis.strip(stdout)).to.equal('No changes to RAILS_ENV, so no new release was created.\n')
  })

  it('reads a key named after an Object.prototype member as unset', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, constructor: 'x'})

    const {stdout} = await runCommand(ConfigSet, ['constructor=x', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.include('=== Changes from v9 to v10\n\n+ constructor=x\n\n')
  })

  it('sets a config var named __proto__', async function () {
    fakePlatform.configVar.update.resolves(Object.fromEntries([...Object.entries(configBefore), ['__proto__', 'x']]))

    const {stdout} = await runCommand(ConfigSet, ['__proto__=x', '--app', 'myapp'])

    const [, body] = fakePlatform.configVar.update.firstCall.args
    expect(Object.keys(body)).to.deep.equal(['__proto__'])
    expect(Object.getOwnPropertyDescriptor(body, '__proto__')?.value).to.equal('x')
    expect(ansis.strip(stdout)).to.include('+ __proto__=x\n')
  })

  it('says when the release phase failed', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
    fakePlatform.release.list.onSecondCall().resolves([{...configRelease, status: 'failed'}])

    const {stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

    expect(ansis.strip(stdout)).to.include("v10's release phase failed, so running dynos keep the v9 values.\n")
  })

  it('rejects --json with a value, without calling the API', async function () {
    const {error} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--json=true', '--app', 'myapp'])

    expect(error?.message).to.equal("--json doesn't take a value. Use --json on its own.")
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.infoForApp.called).to.equal(false)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('rejects --prompt with a value, without calling the API', async function () {
    const {error} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--prompt=true', '--app', 'myapp'])

    expect(error?.message).to.equal("--prompt doesn't take a value. Use --prompt on its own.")
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('sets a var whose value starts with --json= after --', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, FLAGS: '--json=true'})

    const {error} = await runCommand(ConfigSet, ['--app', 'myapp', '--', 'FLAGS=--json=true'])

    expect(error).to.equal(undefined)
    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {FLAGS: '--json=true'})).to.equal(true)
  })

  it('errors without args', async function () {
    const {error} = await runCommand(ConfigSet, ['--app', 'myapp'])

    expect(error?.message).to.contain('Missing 1 required arg:\nKEY=VALUE')
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('sets several config vars', async function () {
    fakePlatform.configVar.update.resolves({...configBefore, A: '1', B: '2'})

    await runCommand(ConfigSet, ['A=1', '--app', 'myapp', 'B=2'])

    expect(fakePlatform.configVar.update.calledOnceWithExactly('myapp', {A: '1', B: '2'})).to.equal(true)
  })

  it('rejects an unknown flag instead of treating it as a config var', async function () {
    const {error} = await runCommand(ConfigSet, ['A=1', '--bogus', '--app', 'myapp'])

    expect(error?.message).to.contain('Nonexistent flag: --bogus')
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  it('errors with invalid args', async function () {
    const {error} = await runCommand(ConfigSet, ['--app', 'myapp', 'WRONG'])

    expect(ansis.strip(error?.message || '')).to.equal('WRONG is invalid. Must be in the format FOO=bar.')
    expect(error?.oclif?.exit).to.equal(1)
  })

  describe('when the output isn\'t a terminal', function () {
    beforeEach(function () {
      setStdoutIsTTY(false)
    })

    it('shows only the names of the config vars it changed', async function () {
      fakePlatform.configVar.update.resolves({...configBefore, NEW_FLAG: 'on', RAILS_ENV: 'staging'})

      const {stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', 'NEW_FLAG=on', 'LANG=en_US.UTF-8', '--app', 'myapp'])

      expect(ansis.strip(stdout)).to.equal(heredoc`
        === Changes from v9 to v10

        - RAILS_ENV
        + RAILS_ENV
        + NEW_FLAG
          LANG

        Values aren't shown because the output isn't a terminal. Use --show-values to show them.
        Running dynos keep the v9 values until they restart on v10, which happens automatically.
      `)
    })

    it('shows the values with --show-values', async function () {
      fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})

      const {stdout} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--show-values', '--app', 'myapp'])

      expect(ansis.strip(stdout)).to.equal(heredoc`
        === Changes from v9 to v10

        - RAILS_ENV=production
        + RAILS_ENV=staging

        Running dynos keep the v9 values until they restart on v10, which happens automatically.
      `)
    })
  })

  it('rejects --show-values with a value, without calling the API', async function () {
    const {error} = await runCommand(ConfigSet, ['RAILS_ENV=staging', '--show-values=true', '--app', 'myapp'])

    expect(error?.message).to.equal("--show-values doesn't take a value. Use --show-values on its own.")
    expect(error?.oclif?.exit).to.equal(2)
    expect(fakePlatform.configVar.update.called).to.equal(false)
  })

  describe('--json', function () {
    it('returns every config var on the app after the update, and the release it created', async function () {
      fakePlatform.configVar.update.resolves({...configBefore, NEW_FLAG: 'on', RAILS_ENV: 'staging'})

      const {json} = await expectJsonSnapshot<{configVar: ConfigVar, release: Release}>(this, ConfigSet, ['RAILS_ENV=staging', 'NEW_FLAG=on', '--app', 'myapp'])

      expect(json.configVar).to.deep.equal({...configBefore, NEW_FLAG: 'on', RAILS_ENV: 'staging'})
      expect(json.release.version).to.equal(10)
    })

    it('omits release when the update created none', async function () {
      fakePlatform.configVar.update.resolves(configBefore)
      stubReleases(fakePlatform, [previousRelease], [previousRelease])

      const {json} = await expectJsonSnapshot<{configVar: ConfigVar, release?: Release}>(this, ConfigSet, ['RAILS_ENV=production', '--app', 'myapp'])

      expect(json).to.deep.equal({configVar: configBefore})
    })

    it('omits release when another release landed while the command ran', async function () {
      fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
      stubReleases(fakePlatform, [previousRelease], [{...configRelease, version: 11}])

      const {json} = await runCommandJson<{configVar: ConfigVar, release?: Release}>(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

      expect(json).to.deep.equal({configVar: {...configBefore, RAILS_ENV: 'staging'}})
    })

    it('omits release when the release lookup after the update fails', async function () {
      fakePlatform.configVar.update.resolves({...configBefore, RAILS_ENV: 'staging'})
      fakePlatform.release.list.onSecondCall().rejects(new Error('Release lookup failed'))

      const {json} = await runCommandJson<{configVar: ConfigVar, release?: Release}>(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'])

      expect(json).to.deep.equal({configVar: {...configBefore, RAILS_ENV: 'staging'}})
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.configVar.update.rejects(new Error('Config update failed'))

      await expectJsonError(ConfigSet, ['RAILS_ENV=staging', '--app', 'myapp'], 'Config update failed')
    })
  })
})
