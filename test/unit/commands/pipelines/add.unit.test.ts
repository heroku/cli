import {APIClient} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {PipelineAmbiguousError, PipelineNotFoundError} from '@heroku/sdk/resources/platform/pipeline'
import {expect} from 'chai'
import inquirer from 'inquirer'
import * as sinon from 'sinon'

import AddCommand from '../../../../src/commands/pipelines/add.js'

type FakePlatform = {
  pipeline: {info: sinon.SinonStub; resolve: sinon.SinonStub}
  pipelineCoupling: {create: sinon.SinonStub}
}

describe('pipelines:add', function () {
  const pipeline = {id: '0123', name: 'example-pipeline'}
  let fakePlatform: FakePlatform
  let prompt: sinon.SinonStub
  let request: sinon.SinonStub

  beforeEach(function () {
    fakePlatform = {
      pipeline: {info: sinon.stub(), resolve: sinon.stub().resolves(pipeline)},
      pipelineCoupling: {create: sinon.stub()},
    }
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    prompt = sinon.stub(inquirer, 'prompt').resolves({})
    request = sinon.stub(APIClient.prototype, 'request').rejects(new Error('Unexpected legacy Platform request'))
  })

  afterEach(function () {
    sinon.restore()
  })

  it('adds a pipeline', async function () {
    const coupling = {id: 'coupling-id', stage: 'production'}
    fakePlatform.pipelineCoupling.create.resolves(coupling)

    const {error, result, stderr, stdout} = await runCommand(AddCommand, [
      '--app', 'example-app', '--stage', 'production', 'example-pipeline',
    ])

    expect(fakePlatform.pipeline.resolve.calledOnceWithExactly('example-pipeline', {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.equal(true)
    expect(fakePlatform.pipeline.info.called).to.equal(false)
    expect(fakePlatform.pipelineCoupling.create.calledOnceWithExactly({app: 'example-app', pipeline: pipeline.id, stage: 'production'})).to.equal(true)
    expect(prompt.calledOnceWithExactly([])).to.equal(true)
    expect(request.called).to.equal(false)
    expect(error).to.equal(undefined)
    expect(result).to.equal(coupling)
    expect(stdout).to.equal('')
    expect(stderr).to.contain('Adding ⬢ example-app to example-pipeline pipeline as production... done')
  })

  it('adds a pipeline with stage specified from prompt', async function () {
    const coupling = {id: 'coupling-id', stage: 'development'}
    fakePlatform.pipelineCoupling.create.resolves(coupling)
    prompt.resolves({stage: 'development'})

    const {error, result, stderr, stdout} = await runCommand(AddCommand, ['--app', 'example-app', 'example-pipeline'])

    expect(fakePlatform.pipeline.resolve.calledOnceWithExactly('example-pipeline', {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.equal(true)
    expect(fakePlatform.pipelineCoupling.create.calledOnceWithExactly({app: 'example-app', pipeline: pipeline.id, stage: 'development'})).to.equal(true)
    expect(prompt.firstCall.args[0]).to.deep.equal([{
      choices: ['development', 'staging', 'production'],
      default: 'production',
      message: 'Stage of example-app',
      name: 'stage',
      type: 'list',
    }])
    expect(error).to.equal(undefined)
    expect(result).to.equal(coupling)
    expect(stdout).to.equal('')
    expect(stderr).to.contain('Adding ⬢ example-app to example-pipeline pipeline as development... done')
  })

  for (const promptedStage of [false, true]) {
    it(`adds a pipeline by disambiguating by user choice of identically named pipelines${promptedStage ? ' and choosing a stage' : ''}`, async function () {
      const name = 'pipeline-with-identical-name-to-another-pipeline'
      const first = {created_at: '2026-01-01T00:00:00Z', id: '0123', name}
      const second = {created_at: '2026-02-01T00:00:00Z', id: '0987', name}
      const coupling = {id: 'coupling-id', stage: 'staging'}
      fakePlatform.pipeline.resolve.rejects(new PipelineAmbiguousError(name, [first, second]))
      fakePlatform.pipelineCoupling.create.resolves(coupling)
      prompt.onFirstCall().resolves({pipeline: second})
      prompt.onSecondCall().resolves(promptedStage ? {stage: 'staging'} : {})

      const args = ['--app', 'example-app', ...(promptedStage ? [] : ['--stage', 'staging']), name]
      const {error, result, stderr, stdout} = await runCommand(AddCommand, args)

      expect(fakePlatform.pipeline.resolve.calledOnceWithExactly(name, {
        clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
      })).to.equal(true)
      expect(fakePlatform.pipelineCoupling.create.calledOnceWithExactly({app: 'example-app', pipeline: second.id, stage: 'staging'})).to.equal(true)
      expect(prompt.firstCall.args[0]).to.deep.equal([{
        choices: [first, second].map(value => ({name: new Date(value.created_at).toString(), value})),
        message: `Which ${name} pipeline?`,
        name: 'pipeline',
        type: 'list',
      }])
      expect(prompt.callCount).to.equal(2)
      expect(prompt.secondCall.args[0]).to.deep.equal(promptedStage
        ? [{
          choices: ['development', 'staging', 'production'],
          default: 'production',
          message: 'Stage of example-app',
          name: 'stage',
          type: 'list',
        }]
        : [])
      expect(error).to.equal(undefined)
      expect(result).to.equal(coupling)
      expect(stdout).to.equal('')
      expect(stderr).to.contain(`Adding ⬢ example-app to ${name} pipeline as staging... done`)
    })
  }

  it('fetches a UUID through the injected platform', async function () {
    const id = '123e4567-e89b-12d3-a456-426655440000'
    const coupling = {id: 'coupling-id', stage: 'production'}
    fakePlatform.pipeline.info.resolves({...pipeline, id})
    fakePlatform.pipelineCoupling.create.resolves(coupling)

    const {error, result} = await runCommand(AddCommand, ['--app', 'example-app', '--stage', 'production', id])

    expect(fakePlatform.pipeline.info.calledOnceWithExactly(id)).to.equal(true)
    expect(fakePlatform.pipeline.resolve.called).to.equal(false)
    expect(fakePlatform.pipelineCoupling.create.calledOnceWithExactly({app: 'example-app', pipeline: id, stage: 'production'})).to.equal(true)
    expect(request.called).to.equal(false)
    expect(error).to.equal(undefined)
    expect(result).to.equal(coupling)
  })

  it('preserves missing-pipeline errors without creating a coupling', async function () {
    fakePlatform.pipeline.resolve.rejects(new PipelineNotFoundError(pipeline.name))

    const {error, stdout} = await runCommand(AddCommand, ['--app', 'example-app', '--stage', 'production', pipeline.name])

    expect(fakePlatform.pipeline.resolve.calledOnceWithExactly(pipeline.name, {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.equal(true)
    expect(error?.message).to.equal('Pipeline not found')
    expect(fakePlatform.pipelineCoupling.create.called).to.equal(false)
    expect(prompt.called).to.equal(false)
    expect(stdout).to.equal('')
  })

  it('passes coupling errors through unchanged', async function () {
    const failure = new Error('App is already coupled to a pipeline')
    fakePlatform.pipelineCoupling.create.rejects(failure)

    const {error, stdout} = await runCommand(AddCommand, ['--app', 'example-app', '--stage', 'production', pipeline.name])

    expect(fakePlatform.pipelineCoupling.create.calledOnceWithExactly({app: 'example-app', pipeline: pipeline.id, stage: 'production'})).to.equal(true)
    expect(error).to.equal(failure)
    expect(stdout).to.equal('')
  })
})
