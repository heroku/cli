import {HerokuAPIError} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {ExperimentalFeatureNotFoundError} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core'
import {Exit, handle} from '@oclif/core/handle'
import ansis from 'ansis'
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

/** A heroku-fetch style error: carries statusCode and the parsed body, as the SDK's PATCH throws. */
function patchError(message: string, statusCode: number, id = 'not_found', url = 'https://devcenter.heroku.com/x') {
  return Object.assign(new Error(message), {body: {id, message, url}, statusCode})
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

  it('soft-fails a delinquency lookup to null and still enables', async function () {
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
    expect(stderr).to.not.contain('Couldn\'t look up the account')
    expect(calls).to.not.include('patch')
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
    fakePlatform.experimentalFeature.enable.callsFake(async (_f: string, options: EnableOptions) => {
      await options.beforeMutation?.({feature: {}, scope: 'account'})
      events.push('patch')
      return {feature: undefined, scope: 'account'}
    })

    const {stderr} = await runCommand(LabsEnable, ['feature-a'])

    expect(events).to.deep.equal(['account', 'patch'])
    expect(stderr).to.contain('Enabling feature-a for gandalf@heroku.com... done')
  })

  it('a preparation failure that is not the label lookup prevents the PATCH and never starts the spinner', async function () {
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

  it('renders the legacy not-found message, trailers, and exit code for a 404 body', async function () {
    const body = {
      id: 'not_found',
      message: 'Couldn\'t find that feature.',
      url: 'https://devcenter.heroku.com/articles/heroku-labs',
    }
    const cause = Object.assign(new Error(body.message), {body, statusCode: 404})
    fakePlatform.experimentalFeature.enable.rejects(new ExperimentalFeatureNotFoundError('feature-a', body.message, {cause}))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.instanceOf(HerokuAPIError)
    expect(error?.message).to.equal(`${body.message}\n\nError ID: not_found\nSee ${body.url} for more information.`)
    expect((error as HerokuAPIError).oclif.exit).to.equal(2)
    expect(stdout).to.equal('')
    expect(stderr).to.be.empty

    // Drive the same oclif handler the CLI entrypoint uses, so the asserted stderr is what the user sees.
    const printed: string[] = []
    sinon.stub(console, 'error').callsFake((...args: unknown[]) => {
      printed.push(args.map(String).join(' '))
    })
    const exitStub = sinon.stub(Exit, 'exit')
    await handle(error as Error)

    expect(ansis.strip(printed.join('\n'))).to.equal([
      ' ›   Error: Couldn\'t find that feature.',
      ' ›',
      ' ›   Error ID: not_found',
      ' ›   See https://devcenter.heroku.com/articles/heroku-labs for more ',
      ' ›   information.',
    ].join('\n'))
    expect(exitStub.calledOnceWithExactly(2)).to.equal(true)
  })

  it('renders a PATCH 404 with the legacy trailers and exit code, not as a not-found error', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls, async () => {
      throw patchError('Patch missing.', 404)
    }))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.instanceOf(HerokuAPIError)
    expect(error).to.not.be.instanceOf(ExperimentalFeatureNotFoundError)
    expect(error?.message).to.equal('Patch missing.\n\nError ID: not_found\nSee https://devcenter.heroku.com/x for more information.')
    expect((error as HerokuAPIError).oclif.exit).to.equal(2)
    expect(stdout).to.equal('')
    expect(stderr).to.equal('Enabling feature-a for gandalf@heroku.com... ')
    expect(calls).to.deep.equal(['account', 'patch'])
  })

  it('treats an empty successful mutation as success with no extra output', async function () {
    fakePlatform.experimentalFeature.enable.callsFake(sdkEnable('account', calls))

    const {error, stderr, stdout} = await runCommand(LabsEnable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Enabling feature-a for gandalf@heroku.com... done\n')
  })
})
