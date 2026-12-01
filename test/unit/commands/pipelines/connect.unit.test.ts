import {runCommand} from '@heroku-cli/test-utils'
import {HTTP} from '@heroku/http-call'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import PipelinesConnect from '../../../../src/commands/pipelines/connect.js'
import GitHubAPI from '../../../../src/lib/pipelines/github-api.js'

describe('pipelines:connect', function () {
  const pipeline = {id: '123-pipeline', name: 'my-pipeline'}
  const repo = {default_branch: 'main', id: 1235, name: 'my-org/my-repo'}
  const link = {id: '123-link'}
  let fakePlatform: {pipeline: {info: sinon.SinonStub}}
  let fakeRepositories: {account: {infoWithToken: sinon.SinonStub}; pipelineRepository: {create: sinon.SinonStub}}
  let githubGetRepo: sinon.SinonStub

  beforeEach(function () {
    fakePlatform = {pipeline: {info: sinon.stub().resolves(pipeline)}}
    fakeRepositories = {
      account: {infoWithToken: sinon.stub().resolves({github: {token: '123-abc'}})},
      pipelineRepository: {create: sinon.stub().resolves(link)},
    }
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    sinon.stub(HerokuSDK.prototype, 'repositories').get(() => fakeRepositories)
    githubGetRepo = sinon.stub(GitHubAPI.prototype, 'getRepo').resolves(repo)
    sinon.stub(HTTP, 'request').rejects(new Error('Unexpected legacy HTTP request'))
  })

  afterEach(function () {
    sinon.restore()
  })

  it('displays an error when the user is not linked to GitHub', async function () {
    fakeRepositories.account.infoWithToken.rejects(new Error('Unauthorized'))
    const {error} = await runCommand(PipelinesConnect, [pipeline.name, `--repo=${repo.name}`])
    expect(error?.message).to.equal('Account not connected to GitHub.')
    expect(fakeRepositories.account.infoWithToken.calledOnceWithExactly()).to.be.true
    expect(githubGetRepo.called).to.be.false
    expect(fakePlatform.pipeline.info.called).to.be.false
    expect(fakeRepositories.pipelineRepository.create.called).to.be.false
  })

  it('shows success and returns the repository link using the normalized pipeline name', async function () {
    const {error, result, stderr, stdout} = await runCommand(PipelinesConnect, [pipeline.name.toUpperCase(), `--repo=${repo.name}`])
    expect(error).to.be.undefined
    expect(result).to.equal(link)
    expect(stderr).to.equal('Linking to repo... done\n')
    expect(stdout).to.equal('')
    expect(fakeRepositories.account.infoWithToken.calledOnceWithExactly()).to.be.true
    expect(githubGetRepo.calledOnceWithExactly(repo.name)).to.be.true
    expect(githubGetRepo.firstCall.thisValue.token).to.equal('123-abc')
    expect(fakePlatform.pipeline.info.calledOnceWithExactly(pipeline.name)).to.be.true
    expect(fakeRepositories.pipelineRepository.create.calledOnceWithExactly(pipeline.id, {repository: repo.id})).to.be.true
  })

  it('shows an error if the GitHub request fails', async function () {
    githubGetRepo.rejects(Object.assign(new Error('Private repository'), {statusCode: 401}))
    const {error} = await runCommand(PipelinesConnect, [pipeline.name, `--repo=${repo.name}`])
    expect(error?.message).to.equal('Couldn\'t access that repo')
    expect(error?.message).not.to.contain(repo.name)
    expect(error).to.have.property('statusCode', 401)
    expect(fakePlatform.pipeline.info.called).to.be.false
    expect(fakeRepositories.pipelineRepository.create.called).to.be.false
  })

  it('preserves pipeline lookup errors without linking', async function () {
    const failure = new Error('Pipeline not found')
    fakePlatform.pipeline.info.rejects(failure)
    const {error} = await runCommand(PipelinesConnect, [pipeline.name, `--repo=${repo.name}`])
    expect(error).to.equal(failure)
    expect(fakeRepositories.pipelineRepository.create.called).to.be.false
  })

  it('preserves repository link errors', async function () {
    const failure = new Error('Repository already connected')
    fakeRepositories.pipelineRepository.create.rejects(failure)
    const {error, stdout} = await runCommand(PipelinesConnect, [pipeline.name, `--repo=${repo.name}`])
    expect(error).to.equal(failure)
    expect(stdout).to.equal('')
  })
})
