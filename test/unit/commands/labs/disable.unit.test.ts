import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {ExperimentalFeatureNotFoundError} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core'
import {expect} from 'chai'
import * as sinon from 'sinon'

import LabsDisable from '../../../../src/commands/labs/disable.js'

type FakePlatform = {
  account: {getWithDelinquency: sinon.SinonStub}
  experimentalFeature: {disable: sinon.SinonStub}
}

/** Stub the SDK mutation: run the command's beforeMutation for the given scope, then resolve. */
function runsHook(scope: 'account' | 'app') {
  return async (_feature: string, options: {beforeMutation?: (r: {feature: unknown; scope: 'account' | 'app'}) => Promise<void> | void}) => {
    await options.beforeMutation?.({feature: {}, scope})
    return {feature: undefined, scope}
  }
}

function buildFakePlatform(): FakePlatform {
  return {
    account: {getWithDelinquency: sinon.stub().resolves({account: {email: 'gandalf@heroku.com'}, delinquency: null})},
    experimentalFeature: {disable: sinon.stub()},
  }
}

describe('labs:disable', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    // The error path skips ux.action.stop(); stop any spinner a test left running. stop() also restores
    // the oclif stdout/stderr write mocks, which sinon.restore() does not cover.
    if (ux.action.running) {
      ux.action.stop('aborted')
    }

    sinon.restore()
  })

  it('labels the spinner with the account email on the account path and passes no app', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(runsHook('account'))

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... done\n')
    expect(fakePlatform.account.getWithDelinquency.callCount).to.equal(1)
    expect(fakePlatform.experimentalFeature.disable.callCount).to.equal(1)
    expect(fakePlatform.experimentalFeature.disable.firstCall.args[0]).to.equal('feature-a')
    expect(fakePlatform.experimentalFeature.disable.firstCall.args[1]).to.deep.include({appIdentity: undefined})
  })

  it('labels the spinner with the app name on the app path and does not read the account', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(runsHook('app'))

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a', '--app=myapp'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Disabling feature-a for ⬢ myapp... done\n')
    expect(fakePlatform.account.getWithDelinquency.called).to.equal(false)
    expect(fakePlatform.experimentalFeature.disable.firstCall.args[1]).to.deep.include({appIdentity: 'myapp'})
  })

  it('warns about account delinquency before the spinner line', async function () {
    const scheduled = new Date(Date.now() + 86_400_000)
    fakePlatform.account.getWithDelinquency.resolves({
      account: {email: 'gandalf@heroku.com'},
      delinquency: {scheduled_suspension_time: scheduled.toISOString()},
    })
    fakePlatform.experimentalFeature.disable.callsFake(runsHook('account'))

    const {stderr} = await runCommand(LabsDisable, ['feature-a'])

    // oclif uses '»' on win32 and '›' elsewhere for the warning glyph.
    const glyph = process.platform === 'win32' ? '»' : '›'
    const warning = ` ${glyph}   Warning: This account is delinquent with payment and we'll suspend it on \n`
    const date = ` ${glyph}   ${scheduled.toUTCString()}.\n`
    expect(stderr).to.equal(`${warning}${date}Disabling feature-a for gandalf@heroku.com... done\n`)
  })

  it('uses "your account" when the account has no email', async function () {
    fakePlatform.account.getWithDelinquency.resolves({account: {email: null}, delinquency: null})
    fakePlatform.experimentalFeature.disable.callsFake(runsHook('account'))

    const {stderr} = await runCommand(LabsDisable, ['feature-a'])

    expect(stderr).to.equal('Disabling feature-a for your account... done\n')
  })

  it('warns and uses "your account" when the account read fails, and still disables', async function () {
    fakePlatform.account.getWithDelinquency.rejects(new Error('account lookup broke'))
    fakePlatform.experimentalFeature.disable.callsFake(runsHook('account'))

    const {error, stderr} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stderr).to.contain('Couldn\'t look up your account; continuing. account lookup broke')
    expect(stderr).to.contain('Disabling feature-a for your account... done')
    expect(fakePlatform.experimentalFeature.disable.callCount).to.equal(1)
  })

  it('rethrows an aborted account read with no warning and no spinner', async function () {
    const abort = Object.assign(new Error('This operation was aborted'), {name: 'AbortError'})
    fakePlatform.account.getWithDelinquency.rejects(abort)
    fakePlatform.experimentalFeature.disable.callsFake(runsHook('account'))
    const startSpy = sinon.spy(ux.action, 'start')

    const {error, stderr} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.instanceOf(Error)
    expect(error?.message).to.equal('This operation was aborted')
    expect(stderr).to.not.contain('Couldn\'t look up your account')
    expect(startSpy.called).to.equal(false)
  })

  it('fails with the SDK not-found error when the feature does not exist', async function () {
    fakePlatform.experimentalFeature.disable.rejects(new ExperimentalFeatureNotFoundError('feature-a', 'Couldn\'t find that feature.'))

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.instanceOf(ExperimentalFeatureNotFoundError)
    expect(error?.message).to.contain('Couldn\'t find that feature.')
    expect(stdout).to.equal('')
    expect(stderr).to.be.empty
  })
})
