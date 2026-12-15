import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {ExperimentalFeatureNotFoundError} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core'
import {expect} from 'chai'
import * as sinon from 'sinon'

import LabsEnable from '../../../../src/commands/labs/enable.js'

type ResolvedLike = {feature: unknown; scope: 'account' | 'app'}
type EnableOptions = {beforeMutation?: (resolved: ResolvedLike) => Promise<void> | void}

type FakePlatform = {
  account: {getWithDelinquency: sinon.SinonStub}
  experimentalFeature: {enable: sinon.SinonStub}
}

/**
 * Fake SDK surface the command depends on. `enable` is stubbed per test to mirror the real contract:
 * resolve scope, await the optional `beforeMutation` hook, then dispatch one PATCH. `calls` records
 * the account read, the hook, and the PATCH so tests can assert ordering and counts.
 */
function buildFakePlatform(calls: string[]): FakePlatform {
  const getWithDelinquency = sinon.stub().callsFake(async () => {
    calls.push('account')
    return {account: {email: 'gandalf@heroku.com'}, delinquency: null}
  })
  return {
    account: {getWithDelinquency},
    experimentalFeature: {enable: sinon.stub()},
  }
}

/** Mirror the SDK mutation flow: resolve, await the hook, then one PATCH (`patch` records the dispatch). */
function sdkEnable(scope: 'account' | 'app', calls: string[], patch: () => Promise<unknown> = async () => ({})) {
  return async (_feature: string, options: EnableOptions) => {
    await options.beforeMutation?.({feature: {}, scope})
    calls.push('patch')
    await patch()
    return {feature: undefined, scope}
  }
}

describe('labs:enable', function () {
  let calls: string[]
  let fakePlatform: FakePlatform

  beforeEach(function () {
    calls = []
    fakePlatform = buildFakePlatform(calls)
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    // The PATCH error path skips ux.action.stop(); stop any spinner a test left running. stop() also restores
    // the oclif stdout/stderr write mocks, which sinon.restore() does not cover.
    if (ux.action.running) {
      ux.action.stop('aborted')
    }

    sinon.restore()
  })

  it('enables a user lab feature', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    const {stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(stdout).to.be.empty
    expect(stderr).to.equal('Enabling feature-a for gandalf@heroku.com... done\n')
  })

  it('enables an app feature', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('app', calls))

    const {stderr, stdout} = await runCommand(LabsEnable, ['feature-a', '-a', 'myapp'])

    expect(stdout).to.be.empty
    expect(stderr).to.contain('Enabling feature-a for ⬢ myapp... done\n')
  })

  it('reads the account exactly once on the account path and passes the app through', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    await runCommand(LabsEnable, ['feature-a'])

    expect(fakePlatform.account.getWithDelinquency.callCount).to.equal(1)
    expect(fakePlatform.experimentalFeature.enable.firstCall.args[0]).to.equal('feature-a')
    expect(fakePlatform.experimentalFeature.enable.firstCall.args[1]).to.deep.include({appIdentity: undefined})
  })

  it('renders the account delinquency warning to stderr before the spinner and PATCH', async function () {
    const scheduled = new Date(Date.now() + 86_400_000)
    fakePlatform.account.getWithDelinquency.callsFake(async () => {
      calls.push('account')
      return {account: {email: 'gandalf@heroku.com'}, delinquency: {scheduled_suspension_time: scheduled.toISOString()}}
    })
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    const {stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(stdout).to.be.empty
    expect(stderr).to.equal(` ›   Warning: This account is delinquent with payment and we'll suspend it on \n ›   ${scheduled.toUTCString()}.\nEnabling feature-a for gandalf@heroku.com... done\n`)
    expect(calls).to.deep.equal(['account', 'patch'])
  })

  it('renders no warning and still enables when delinquency is null', async function () {
    fakePlatform.account.getWithDelinquency.callsFake(async () => {
      calls.push('account')
      return {account: {email: 'gandalf@heroku.com'}, delinquency: null}
    })
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    const {error, stderr} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stderr).to.equal('Enabling feature-a for gandalf@heroku.com... done\n')
  })

  it('rethrows an abort during the account label lookup with no warning and no PATCH', async function () {
    const abort = Object.assign(new Error('This operation was aborted'), {name: 'AbortError'})
    fakePlatform.account.getWithDelinquency.rejects(abort)
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    const {error, stderr} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.instanceOf(Error)
    expect(error?.message).to.equal('This operation was aborted')
    expect(stderr).to.not.contain('Couldn\'t look up your account')
    // The abort fires inside beforeMutation, before the PATCH step pushes 'patch', so no PATCH is recorded.
    expect(calls).to.deep.equal([])
  })

  it('a failed account label lookup warns, uses the fallback label, and still sends the PATCH', async function () {
    fakePlatform.account.getWithDelinquency.rejects(new Error('account lookup broke'))
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    const {error, stderr} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.undefined
    expect(calls).to.deep.equal(['patch'])
    expect(stderr).to.contain('account lookup broke')
    expect(stderr).to.contain('Enabling feature-a for your account... done')
  })

  it('does not read the account for an app-scoped feature and starts the spinner for the app', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('app', calls))

    const {error, stderr} = await runCommand(LabsEnable, ['feature-a', '-a', 'myapp'])

    expect(error).to.be.undefined
    expect(fakePlatform.account.getWithDelinquency.called).to.equal(false)
    expect(calls).to.deep.equal(['patch'])
    expect(stderr).to.contain('Enabling feature-a for ⬢ myapp... done\n')
  })

  it('starts the spinner before the PATCH is dispatched', async function () {
    const events: string[] = []
    fakePlatform.account.getWithDelinquency.callsFake(async () => {
      events.push('account')
      return {account: {email: 'gandalf@heroku.com'}, delinquency: null}
    })
    // Wrap ux.action.start so the 'spinner' event is recorded at the real start call, while still starting the spinner.
    const startSpinner = ux.action.start.bind(ux.action)
    sinon.stub(ux.action, 'start').callsFake((...args: Parameters<typeof startSpinner>) => {
      events.push('spinner')
      startSpinner(...args)
    })
    fakePlatform.experimentalFeature.enable.callsFake(async (_f: string, options: EnableOptions) => {
      await options.beforeMutation?.({feature: {}, scope: 'account'})
      events.push('patch')
      return {feature: undefined, scope: 'account'}
    })

    const {stderr} = await runCommand(LabsEnable, ['feature-a'])

    expect(events).to.deep.equal(['account', 'spinner', 'patch'])
    expect(stderr).to.contain('Enabling feature-a for gandalf@heroku.com... done')
  })

  it('prevents the PATCH when preparation fails after the spinner starts', async function () {
    const failure = new Error('preparation failed')
    // Label lookup succeeds, so the only failure is the preparation step the SDK itself reports.
    fakePlatform.account.getWithDelinquency.resolves({account: {email: 'gandalf@heroku.com'}, delinquency: null})
    fakePlatform.experimentalFeature.enable.callsFake(async (_f: string, options: {beforeMutation?: (r: {feature: unknown; scope: 'account' | 'app'}) => Promise<void>}) => {
      await options.beforeMutation?.({feature: {}, scope: 'account'})
      throw failure
    })
    const startSpy = sinon.spy(ux.action, 'start')

    const {error, stderr} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.equal(failure)
    expect(calls).to.not.include('patch')
    // Spinner-before-PATCH (4A): the callback has already started the spinner by the time the failure is raised.
    expect(startSpy.calledOnce).to.equal(true)
    expect(ux.action.running).to.equal(false)
    expect(stderr).to.not.contain('done')
  })

  it('fails with the SDK not-found error and sends no PATCH when the feature does not exist', async function () {
    fakePlatform.experimentalFeature.enable.rejects(new ExperimentalFeatureNotFoundError('feature-a', 'Couldn\'t find that feature.'))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.instanceOf(ExperimentalFeatureNotFoundError)
    expect(error?.message).to.contain('Couldn\'t find that feature.')
    expect(stdout).to.equal('')
    expect(stderr).to.be.empty
    expect(calls).to.not.include('patch')
  })

  it('treats an empty successful mutation as success with no extra output', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Enabling feature-a for gandalf@heroku.com... done\n')
  })
})
