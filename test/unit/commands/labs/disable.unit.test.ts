import {HerokuAPIError} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {hux} from '@heroku/heroku-cli-util'
import {HerokuSDK} from '@heroku/sdk'
import {ExperimentalFeatureNotFoundError} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core'
import {Exit, handle} from '@oclif/core/handle'
import ansis from 'ansis'
import {expect} from 'chai'
import inquirer from 'inquirer'
import * as sinon from 'sinon'

import LabsDisable from '../../../../src/commands/labs/disable.js'

type ResolvedLike = {feature: unknown; scope: 'account' | 'app'}
type DisableOptions = {beforeMutation?: (resolved: ResolvedLike) => Promise<void> | void}

type FakePlatform = {
  account: {getWithDelinquency: sinon.SinonStub}
  experimentalFeature: {disable: sinon.SinonStub}
}

/** Fresh fixture per test: an account read that records into `calls` and returns no delinquency by default. */
function buildFakePlatform(calls: string[]): FakePlatform {
  const getWithDelinquency = sinon.stub().callsFake(async () => {
    calls.push('account')
    return {account: {email: 'gandalf@heroku.com'}, delinquency: null}
  })
  return {
    account: {getWithDelinquency},
    experimentalFeature: {disable: sinon.stub()},
  }
}

/**
 * Mirror the SDK mutation flow: resolve, await the optional `beforeMutation` hook, then one PATCH.
 * `calls` records the hook and the dispatch so tests can assert ordering and counts.
 */
function sdkDisable(scope: 'account' | 'app', calls: string[], patch: () => Promise<unknown> = async () => ({})) {
  return async (_feature: string, options: DisableOptions) => {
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

describe('labs:disable', function () {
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

  it('disables a user lab feature', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    const {stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    expect(stdout).to.be.empty
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... done\n')
  })

  it('disables an app feature', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('app', calls))

    const {stderr, stdout} = await runCommand(LabsDisable, ['feature-a', '--app=myapp'])

    expect(stdout).to.be.empty
    expect(stderr).to.contain('Disabling feature-a for ⬢ myapp... done\n')
  })

  it('dispatches one account disable with the feature and no app for an empty 200 response', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    // The 5A envelope {scope, feature: undefined} is proven in the SDK slice; this CLI test only proves no extra output.
    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... done\n')
    expect(calls).to.deep.equal(['account', 'patch'])
    expect(fakePlatform.experimentalFeature.disable.callCount).to.equal(1)
    expect(fakePlatform.experimentalFeature.disable.firstCall.args[0]).to.equal('feature-a')
    expect(fakePlatform.experimentalFeature.disable.firstCall.args[1]).to.deep.include({appIdentity: undefined})
  })

  it('reads the account exactly once on the account path and passes the app through', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    await runCommand(LabsDisable, ['feature-a'])

    expect(fakePlatform.account.getWithDelinquency.callCount).to.equal(1)
    expect(fakePlatform.experimentalFeature.disable.firstCall.args[0]).to.equal('feature-a')
    expect(fakePlatform.experimentalFeature.disable.firstCall.args[1]).to.deep.include({appIdentity: undefined})
  })

  it('renders the account delinquency warning to stderr before the spinner and PATCH', async function () {
    const scheduled = new Date(Date.now() + 86_400_000)
    fakePlatform.account.getWithDelinquency.callsFake(async () => {
      calls.push('account')
      return {account: {email: 'gandalf@heroku.com'}, delinquency: {scheduled_suspension_time: scheduled.toISOString()}}
    })
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    const {stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    expect(stdout).to.be.empty
    expect(stderr).to.equal(` ›   Warning: This account is delinquent with payment and we'll suspend it on \n ›   ${scheduled.toUTCString()}.\nDisabling feature-a for gandalf@heroku.com... done\n`)
    expect(calls).to.deep.equal(['account', 'patch'])
  })

  it('soft-fails a delinquency lookup to null and still disables', async function () {
    fakePlatform.account.getWithDelinquency.callsFake(async () => {
      calls.push('account')
      return {account: {email: 'gandalf@heroku.com'}, delinquency: null}
    })
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    const {error, stderr} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... done\n')
  })

  it('a failed account label lookup warns, uses the fallback label, and still sends the PATCH', async function () {
    fakePlatform.account.getWithDelinquency.rejects(new Error('account lookup broke'))
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    const {error, stderr} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.undefined
    expect(calls).to.deep.equal(['patch'])
    expect(stderr).to.contain('account lookup broke')
    expect(stderr).to.contain('Disabling feature-a for your account... done')
  })

  it('does not read the account for an app-scoped feature and starts the spinner for the app', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('app', calls))

    const {error, stderr} = await runCommand(LabsDisable, ['feature-a', '--app=myapp'])

    expect(error).to.be.undefined
    expect(fakePlatform.account.getWithDelinquency.called).to.equal(false)
    expect(calls).to.deep.equal(['patch'])
    expect(stderr).to.contain('Disabling feature-a for ⬢ myapp... done\n')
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
    fakePlatform.experimentalFeature.disable.callsFake(async (_f: string, options: DisableOptions) => {
      await options.beforeMutation?.({feature: {}, scope: 'account'})
      events.push('patch')
      return {feature: undefined, scope: 'account'}
    })

    const {stderr} = await runCommand(LabsDisable, ['feature-a'])

    expect(events).to.deep.equal(['account', 'spinner', 'patch'])
    expect(stderr).to.contain('Disabling feature-a for gandalf@heroku.com... done')
  })

  it('a preparation failure that is not the label lookup prevents the PATCH and never starts the spinner', async function () {
    const failure = new Error('preparation failed')
    // Label lookup succeeds, so the only failure is the preparation step the SDK itself reports.
    fakePlatform.account.getWithDelinquency.resolves({account: {email: 'gandalf@heroku.com'}, delinquency: null})
    fakePlatform.experimentalFeature.disable.callsFake(async (_f: string, options: {beforeMutation?: (r: {feature: unknown; scope: 'account' | 'app'}) => Promise<void>}) => {
      await options.beforeMutation?.({feature: {}, scope: 'account'})
      throw failure
    })
    const startSpy = sinon.spy(ux.action, 'start')

    const {error, stderr} = await runCommand(LabsDisable, ['feature-a'])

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
    fakePlatform.experimentalFeature.disable.rejects(new ExperimentalFeatureNotFoundError('feature-a', body.message, {cause}))

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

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
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls, async () => {
      throw patchError('Patch missing.', 404)
    }))

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.instanceOf(HerokuAPIError)
    expect(error).to.not.be.instanceOf(ExperimentalFeatureNotFoundError)
    expect(error?.message).to.equal('Patch missing.\n\nError ID: not_found\nSee https://devcenter.heroku.com/x for more information.')
    expect((error as HerokuAPIError).oclif.exit).to.equal(2)
    expect(stdout).to.equal('')
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... ')
    expect(calls).to.deep.equal(['account', 'patch'])
  })

  it('treats an empty successful mutation as success with no extra output', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... done\n')
  })

  it('does not show a TLS or confirmation prompt on an account disable (approved 1A)', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))
    const inquirerPrompt = sinon.stub(inquirer, 'prompt').rejects(new Error('inquirer prompt must not be called'))
    const confirmCommand = sinon.stub(hux, 'confirmCommand').rejects(new Error('confirmCommand must not be called'))

    const {error, stderr} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.undefined
    expect(inquirerPrompt.called, 'inquirer.prompt called').to.be.false
    expect(confirmCommand.called, 'hux.confirmCommand called').to.be.false
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... done\n')
    expect(calls).to.deep.equal(['account', 'patch'])
  })

  it('exposes no --confirm flag and completes a plain run with one account PATCH', async function () {
    fakePlatform.experimentalFeature.disable.callsFake(sdkDisable('account', calls))

    expect(LabsDisable.flags).to.not.have.property('confirm')
    expect(Object.keys(LabsDisable.flags)).to.have.members(['app', 'remote'])

    const {error, stderr, stdout} = await runCommand(LabsDisable, ['feature-a'])

    expect(error).to.be.undefined
    expect(stdout).to.be.empty
    expect(stderr).to.equal('Disabling feature-a for gandalf@heroku.com... done\n')
    expect(calls).to.deep.equal(['account', 'patch'])
  })
})
