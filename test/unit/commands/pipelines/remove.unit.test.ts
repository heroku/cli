import {APIClient} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {CouplingNotFoundError} from '@heroku/sdk/extensions/platform'
import {expect} from 'chai'
import {readFileSync} from 'node:fs'
import * as sinon from 'sinon'

import PipelinesRemove from '../../../../src/commands/pipelines/remove.js'

describe('pipelines:remove', function () {
  let fakePlatform: {pipelineCoupling: {removeByApp: sinon.SinonStub}}
  let request: sinon.SinonStub

  const app = 'example'
  const id = '0123'
  const coupling = {id, stage: 'production'}

  beforeEach(function () {
    fakePlatform = {pipelineCoupling: {removeByApp: sinon.stub()}}
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    request = sinon.stub(APIClient.prototype, 'request').rejects(new Error('Unexpected legacy Platform request'))
  })

  afterEach(function () {
    sinon.restore()
  })

  it('declares the optional SDK coupling payload return type using the root SDK import', function () {
    const source = readFileSync(new URL('../../../../src/commands/pipelines/remove.ts', import.meta.url), 'utf8')

    expect(source).to.include("import type {HerokuSDK} from '@heroku/sdk'")
    expect(source).to.include("async run(): Promise<Awaited<ReturnType<HerokuSDK['platform']['pipelineCoupling']['delete']>> | undefined>")

    const empty: Awaited<ReturnType<PipelinesRemove['run']>> = undefined
    expect(empty).to.equal(undefined)
  })

  it('displays the right messages', async function () {
    fakePlatform.pipelineCoupling.removeByApp.resolves(coupling)

    const {error, result, stderr, stdout} = await runCommand(PipelinesRemove, ['--app=example'])

    expect(fakePlatform.pipelineCoupling.removeByApp.calledOnceWithExactly(app)).to.equal(true)
    expect(request.called).to.equal(false)
    expect(error).to.equal(undefined)
    expect(result).to.equal(coupling)
    expect(stdout).to.equal('')
    expect(stderr).to.equal(`Removing ⬢ ${app}... done\n`)
  })

  it('passes typed coupling errors through unchanged', async function () {
    const cause = Object.assign(new Error("Couldn't find that pipeline coupling."), {statusCode: 404})
    const failure = new CouplingNotFoundError(cause.message, cause)
    fakePlatform.pipelineCoupling.removeByApp.rejects(failure)

    const {error, stderr, stdout} = await runCommand(PipelinesRemove, ['--app=example'])

    expect(fakePlatform.pipelineCoupling.removeByApp.calledOnceWithExactly(app)).to.equal(true)
    expect(request.called).to.equal(false)
    expect(error).to.equal(failure)
    expect(error?.message).to.equal(cause.message)
    expect(failure.cause).to.equal(cause)
    expect(stdout).to.equal('')
    expect(stderr).to.equal(`Removing ⬢ ${app}... `)
  })
})
