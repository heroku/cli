import {HerokuAPIError} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {ExperimentalFeatureNotFoundError} from '@heroku/sdk/extensions/platform'
import {Exit, handle} from '@oclif/core/handle'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import LabsInfo from '../../../../src/commands/labs/info.js'

type FakePlatform = {
  experimentalFeature: {info: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    experimentalFeature: {info: sinon.stub()},
  }
}

describe('labs:info', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('shows user labs feature info', async function () {
    fakePlatform.experimentalFeature.info.resolves({
      feature: {
        description: 'a user lab feature',
        doc_url: 'https://devcenter.heroku.com',
        enabled: true,
        name: 'feature-a',
      },
      scope: 'account',
    })

    const {stderr, stdout} = await runCommand(LabsInfo, ['feature-a'])

    expect(stdout).to.equal('=== feature-a\n\nDescription: a user lab feature\nEnabled:     true\nDocs:        https://devcenter.heroku.com\n')
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.info.firstCall.args).to.deep.equal(['feature-a', {appIdentity: undefined}])
  })

  it('shows user labs feature info as json', async function () {
    fakePlatform.experimentalFeature.info.resolves({
      feature: {
        description: 'a user lab feature',
        doc_url: 'https://devcenter.heroku.com',
        enabled: true,
        name: 'feature-a',
      },
      scope: 'account',
    })

    const {stderr, stdout} = await runCommand(LabsInfo, ['feature-a', '--json'])

    expect(stdout).to.equal(`{
  "description": "a user lab feature",
  "doc_url": "https://devcenter.heroku.com",
  "enabled": true,
  "name": "feature-a"
}
`)
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.info.calledOnce).to.equal(true)
  })

  it('shows app labs feature info', async function () {
    fakePlatform.experimentalFeature.info.resolves({
      feature: {
        description: 'an app labs feature',
        doc_url: 'https://devcenter.heroku.com',
        enabled: true,
        name: 'feature-a',
      },
      scope: 'app',
    })

    const {stderr, stdout} = await runCommand(LabsInfo, ['feature-a', '-a', 'myapp'])

    expect(stdout).to.equal('=== feature-a\n\nDescription: an app labs feature\nEnabled:     true\nDocs:        https://devcenter.heroku.com\n')
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.info.calledOnceWithExactly('feature-a', {appIdentity: 'myapp'})).to.equal(true)
  })

  it('fails with the SDK not-found error when no account or app feature matches', async function () {
    fakePlatform.experimentalFeature.info.rejects(new ExperimentalFeatureNotFoundError('feature-a', 'Feature not found', {cause: new Error('x')}))

    const {error, stderr, stdout} = await runCommand(LabsInfo, ['feature-a'])

    // No server body on the cause, so the CLI passes the SDK error through unchanged.
    expect(error).to.be.instanceOf(ExperimentalFeatureNotFoundError)
    expect(error?.message).to.equal('Feature not found')
    expect(stdout).to.equal('')
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.info.calledOnce).to.equal(true)
  })

  it('shows account lookup hits for app-scoped feature info', async function () {
    fakePlatform.experimentalFeature.info.resolves({
      feature: {
        description: 'a user lab feature',
        doc_url: 'https://devcenter.heroku.com',
        enabled: true,
        name: 'feature-a',
      },
      scope: 'account',
    })

    const {error, stderr, stdout} = await runCommand(LabsInfo, ['feature-a', '-a', 'myapp'])

    expect(error).to.be.undefined
    expect(stdout).to.equal('=== feature-a\n\nDescription: a user lab feature\nEnabled:     true\nDocs:        https://devcenter.heroku.com\n')
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.info.calledOnceWithExactly('feature-a', {appIdentity: 'myapp'})).to.equal(true)
  })

  it('keeps the legacy trailers and exit code for a non-404 lookup failure', async function () {
    fakePlatform.experimentalFeature.info.rejects(Object.assign(new Error('Too many requests.'), {
      body: {id: 'rate_limit', message: 'Too many requests.', url: 'https://devcenter.heroku.com/x'},
      statusCode: 429,
    }))

    const {error, stderr, stdout} = await runCommand(LabsInfo, ['feature-a'])

    expect(error).to.be.instanceOf(HerokuAPIError)
    expect(error?.message).to.equal('Too many requests.\n\nError ID: rate_limit\nSee https://devcenter.heroku.com/x for more information.')
    expect((error as HerokuAPIError).oclif.exit).to.equal(2)
    expect(stdout).to.equal('')
    expect(stderr).to.be.empty
  })

  it('renders the legacy not-found message, trailers, and exit code for a 404 body', async function () {
    const body = {
      id: 'not_found',
      message: 'Couldn\'t find that feature.',
      url: 'https://devcenter.heroku.com/articles/heroku-labs',
    }
    const cause = Object.assign(new Error(body.message), {body, statusCode: 404})
    fakePlatform.experimentalFeature.info.rejects(new ExperimentalFeatureNotFoundError('feature-a', body.message, {cause}))

    const {error, stderr, stdout} = await runCommand(LabsInfo, ['feature-a'])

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
})
