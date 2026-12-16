import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {ExperimentalFeatureNotFoundError} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import LabsEnable from '../../../../src/commands/labs/enable.js'
import {withRealUxAction} from '../../../helpers/ux-stub.js'

type Details = {account: {email?: null | string}; delinquency: null | {scheduled_suspension_time: string}}
type FakePlatform = {
  experimentalFeature: {enable: sinon.SinonStub}
}

/**
 * Stub the SDK mutation. Like the real SDK, pass the account details to beforeMutation only when
 * includeAccount was requested; then resolve with the given scope.
 */
function runsHook(scope: 'account' | 'app', details?: Details) {
  return async (_feature: string, options: {beforeMutation?: (r: unknown, d?: Details) => Promise<void> | void; includeAccount?: boolean}) => {
    const passed = options.includeAccount ? details : undefined
    await options.beforeMutation?.({feature: {}, scope}, passed)
    return {feature: undefined, scope}
  }
}

const gandalf: Details = {account: {email: 'gandalf@heroku.com'}, delinquency: null}

describe('labs:enable', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = {experimentalFeature: {enable: sinon.stub()}}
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

  it('requests the account through the SDK and labels the spinner with the email on the account path', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(runsHook('account', gandalf))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Enabling feature-a for gandalf@heroku.com... done\n')
    expect(fakePlatform.experimentalFeature.enable.firstCall.args[1]).to.deep.include({appIdentity: undefined, includeAccount: true})
  })

  it('labels the spinner with the app name on the app path', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(runsHook('app'))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a', '-a', 'myapp'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Enabling feature-a for ⬢ myapp... done\n')
    expect(fakePlatform.experimentalFeature.enable.firstCall.args[1]).to.deep.include({appIdentity: 'myapp'})
  })

  it('warns about account delinquency before the spinner line', async function () {
    const scheduled = new Date(Date.now() + 86_400_000)
    fakePlatform.experimentalFeature.enable.callsFake(runsHook('account', {
      account: {email: 'gandalf@heroku.com'},
      delinquency: {scheduled_suspension_time: scheduled.toISOString()},
    }))

    const {stderr} = await runCommand(LabsEnable, ['feature-a'])

    // oclif uses '»' on win32 and '›' elsewhere for the warning glyph.
    const glyph = process.platform === 'win32' ? '»' : '›'
    expect(stderr).to.contain(` ${glyph}   Warning: This account is delinquent with payment and we'll suspend it on `)
    expect(stderr).to.contain(` ${glyph}   ${scheduled.toUTCString()}.\n`)
    expect(stderr).to.contain('Enabling feature-a for gandalf@heroku.com... done\n')
    expect(stderr.indexOf('Warning:')).to.be.lessThan(stderr.indexOf('Enabling feature-a'))
  })

  it('uses "your account" when the account has no email', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(runsHook('account', {account: {email: null}, delinquency: null}))

    const {stderr} = await runCommand(LabsEnable, ['feature-a'])

    expect(stderr).to.equal('Enabling feature-a for your account... done\n')
  })

  it('starts the spinner before the PATCH and leaves it stopped when the PATCH fails', async function () {
    let runningAtPatch = false
    let labelAtPatch: string | undefined
    fakePlatform.experimentalFeature.enable.callsFake(async (_feature: string, options: {beforeMutation?: (r: unknown, d?: Details) => void; includeAccount?: boolean}) => {
      await options.beforeMutation?.({feature: {}, scope: 'account'}, gandalf)
      runningAtPatch = ux.action.task?.active === true
      labelAtPatch = ux.action.task?.action === undefined ? undefined : ansis.strip(ux.action.task.action)
      throw new Error('PATCH exploded')
    })

    const {error} = await withRealUxAction(() => runCommand(LabsEnable, ['feature-a']))

    expect(error?.message).to.equal('PATCH exploded')
    expect(labelAtPatch).to.equal('Enabling feature-a for gandalf@heroku.com')
    expect(runningAtPatch).to.equal(true)
    expect(ux.action.task).to.equal(undefined)
    expect(fakePlatform.experimentalFeature.enable.callCount).to.equal(1)
  })

  it('fails with the SDK not-found error when the feature does not exist', async function () {
    fakePlatform.experimentalFeature.enable.rejects(new ExperimentalFeatureNotFoundError('feature-a', 'Couldn\'t find that feature.'))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.instanceOf(ExperimentalFeatureNotFoundError)
    expect(error?.message).to.contain('Couldn\'t find that feature.')
    expect(stdout).to.equal('')
    expect(stderr).to.be.empty
  })
})
