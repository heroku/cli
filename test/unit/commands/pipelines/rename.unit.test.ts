import {APIClient} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {PipelineAmbiguousError, PipelineNotFoundError} from '@heroku/sdk/resources/platform/pipeline'
import {expect} from 'chai'
import inquirer from 'inquirer'
import * as sinon from 'sinon'

import PipelinesRename from '../../../../src/commands/pipelines/rename.js'

type FakePlatform = {
  pipeline: {info: sinon.SinonStub; resolve: sinon.SinonStub; update: sinon.SinonStub}
}

describe('pipelines:rename', function () {
  const oldName = 'polaris'
  const newName = 'vega'
  const id = '12345'
  let fakePlatform: FakePlatform
  let request: sinon.SinonStub

  beforeEach(function () {
    fakePlatform = {pipeline: {info: sinon.stub(), resolve: sinon.stub().resolves({id, name: oldName}), update: sinon.stub()}}
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    request = sinon.stub(APIClient.prototype, 'request').rejects(new Error('Unexpected legacy Platform request'))
  })

  afterEach(function () {
    sinon.restore()
  })

  it('displays the right messages', async function () {
    const pipeline = {id, name: newName}
    fakePlatform.pipeline.update.resolves(pipeline)

    const {error, result, stderr, stdout} = await runCommand(PipelinesRename, [oldName, newName])

    expect(fakePlatform.pipeline.resolve.calledOnceWithExactly(oldName, {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.equal(true)
    expect(fakePlatform.pipeline.info.called).to.equal(false)
    expect(fakePlatform.pipeline.update.calledOnceWithExactly(id, {name: newName})).to.equal(true)
    expect(request.called).to.equal(false)
    expect(error).to.equal(undefined)
    expect(result).to.equal(pipeline)
    expect(stdout).to.equal('')
    expect(stderr).to.include(`Renaming ${oldName} pipeline to ${newName}... done`)
  })

  it('fetches a UUID through the injected platform', async function () {
    const uuid = '123e4567-e89b-12d3-a456-426655440000'
    const pipeline = {id: uuid, name: newName}
    fakePlatform.pipeline.info.resolves({...pipeline, name: oldName})
    fakePlatform.pipeline.update.resolves(pipeline)

    const {error, result} = await runCommand(PipelinesRename, [uuid, newName])

    expect(fakePlatform.pipeline.info.calledOnceWithExactly(uuid)).to.equal(true)
    expect(fakePlatform.pipeline.resolve.called).to.equal(false)
    expect(fakePlatform.pipeline.update.calledOnceWithExactly(uuid, {name: newName})).to.equal(true)
    expect(request.called).to.equal(false)
    expect(error).to.equal(undefined)
    expect(result).to.equal(pipeline)
  })

  it('renames the chosen duplicate pipeline', async function () {
    const first = {created_at: '2026-01-01T00:00:00Z', id, name: oldName}
    const second = {...first, id: 'chosen-id'}
    const pipeline = {...second, name: newName}
    fakePlatform.pipeline.resolve.rejects(new PipelineAmbiguousError(oldName, [first, second]))
    fakePlatform.pipeline.update.resolves(pipeline)
    const prompt = sinon.stub(inquirer, 'prompt').resolves({pipeline: second})

    const {error, result, stderr, stdout} = await runCommand(PipelinesRename, [oldName, newName])

    expect(fakePlatform.pipeline.resolve.calledOnceWithExactly(oldName, {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.equal(true)
    expect(prompt.calledOnce).to.equal(true)
    expect(fakePlatform.pipeline.update.calledOnceWithExactly(second.id, {name: newName})).to.equal(true)
    expect(error).to.equal(undefined)
    expect(result).to.equal(pipeline)
    expect(stdout).to.equal('')
    expect(stderr).to.include(`Renaming ${oldName} pipeline to ${newName}... done`)
  })

  it('preserves missing-pipeline errors without updating', async function () {
    fakePlatform.pipeline.resolve.rejects(new PipelineNotFoundError(oldName))

    const {error, stdout} = await runCommand(PipelinesRename, [oldName, newName])

    expect(fakePlatform.pipeline.resolve.calledOnceWithExactly(oldName, {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.equal(true)
    expect(error?.message).to.equal('Pipeline not found')
    expect(fakePlatform.pipeline.update.called).to.equal(false)
    expect(stdout).to.equal('')
  })

  it('passes update errors through unchanged', async function () {
    const failure = new Error('Name is invalid')
    fakePlatform.pipeline.update.rejects(failure)

    const {error, stdout} = await runCommand(PipelinesRename, [oldName, newName])

    expect(fakePlatform.pipeline.update.calledOnceWithExactly(id, {name: newName})).to.equal(true)
    expect(error).to.equal(failure)
    expect(stdout).to.equal('')
  })
})
