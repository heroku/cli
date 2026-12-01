import {APIClient} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {color, hux} from '@heroku/heroku-cli-util'
import {HTTP} from '@heroku/http-call'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import SetupCommand from '../../../../src/commands/pipelines/setup.js'
import GitHubAPI from '../../../../src/lib/pipelines/github-api.js'

describe('pipelines:setup', function () {
  const archiveURL = 'https://example.com/archive.tar.gz'
  const pipeline = {id: '123-pipeline', name: 'my-pipeline'}
  const repo = {default_branch: 'main', id: 123, name: 'my-org/my-repo'}
  const prodApp = {id: '123-prod-app', name: pipeline.name}
  const stagingApp = {id: '123-staging-app', name: `${pipeline.name}-staging`}
  const appSetups = [{app: prodApp, id: '1'}, {app: stagingApp, id: '2'}]
  const appLink = {id: 'staging-link'}
  const settings = {
    auto_deploy: true,
    pull_requests: {auto_deploy: true, auto_destroy: true, enabled: true},
    wait_for_ci: true,
  }
  const team = 'test-org'
  let fakePlatform: {
    account: {infoByUser: sinon.SinonStub};
    pipeline: {create: sinon.SinonStub};
    team: {info: sinon.SinonStub};
    withOptions: sinon.SinonStub;
  }
  let fakeRepositories: {
    account: {infoWithToken: sinon.SinonStub};
    appLink: {update: sinon.SinonStub};
    githubTarball: {info: sinon.SinonStub};
    pipelineRepository: {create: sinon.SinonStub; update: sinon.SinonStub};
  }
  let promptStub: sinon.SinonStub
  let confirmStub: sinon.SinonStub
  let openUrlStub: sinon.SinonStub
  let apiPost: sinon.SinonStub
  let apiGet: sinon.SinonStub
  let githubGetRepo: sinon.SinonStub

  beforeEach(function () {
    fakePlatform = {
      account: {infoByUser: sinon.stub().resolves({id: '1234-567'})},
      pipeline: {create: sinon.stub().resolves(pipeline)},
      team: {info: sinon.stub().resolves({id: '89-0123-456'})},
      withOptions: sinon.stub(),
    }
    fakePlatform.withOptions.returns(fakePlatform)
    fakeRepositories = {
      account: {infoWithToken: sinon.stub().resolves({github: {token: '123-abc'}})},
      appLink: {update: sinon.stub().resolves(appLink)},
      githubTarball: {info: sinon.stub().resolves({archive_link: archiveURL})},
      pipelineRepository: {create: sinon.stub().resolves({id: 'repo-link'}), update: sinon.stub().resolves({ci: true})},
    }
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    sinon.stub(HerokuSDK.prototype, 'repositories').get(() => fakeRepositories)
    githubGetRepo = sinon.stub(GitHubAPI.prototype, 'getRepo').resolves(repo)
    sinon.stub(HTTP, 'request').rejects(new Error('Unexpected legacy repository request'))
    promptStub = sinon.stub(hux, 'prompt')
    promptStub.onFirstCall().resolves(pipeline.name)
    promptStub.onSecondCall().resolves(repo.name)
    confirmStub = sinon.stub(hux, 'confirm').resolves(true)
    openUrlStub = sinon.stub(hux, 'openUrl').resolves(true)
    apiPost = sinon.stub().callsFake(async (path, {body}) => {
      expect(path).to.equal('/app-setups')
      const setup = appSetups.find(item => item.app.name === body.app.name)
      expect(setup).to.exist
      return {body: setup}
    })
    sinon.stub(APIClient.prototype, 'post').callsFake(apiPost)
    apiGet = sinon.stub().callsFake(async path => {
      expect(path).to.match(/^\/app-setups\/[12]$/)
      return {body: {status: 'succeeded'}}
    })
    sinon.stub(APIClient.prototype, 'get').callsFake(apiGet)
  })

  afterEach(function () {
    sinon.restore()
  })

  function assertSetupCalls(organization?: string, ci = true) {
    expect(fakeRepositories.account.infoWithToken.calledOnceWithExactly()).to.be.true
    expect(githubGetRepo.calledOnceWithExactly(repo.name)).to.be.true
    expect(githubGetRepo.firstCall.thisValue.token).to.equal('123-abc')
    expect(fakePlatform.withOptions.calledOnceWithExactly({headers: {Accept: 'application/vnd.heroku+json; version=3.pipelines'}})).to.be.true
    expect(fakePlatform.pipeline.create.calledOnceWithExactly({
      generation: {name: 'cedar'},
      name: pipeline.name,
      owner: {id: organization ? '89-0123-456' : '1234-567', type: organization ? 'team' : 'user'},
    })).to.be.true
    expect(fakePlatform.team.info.called).to.equal(Boolean(organization))
    expect(fakePlatform.account.infoByUser.called).to.equal(!organization)
    if (organization) {
      expect(fakePlatform.team.info.calledOnceWithExactly(organization)).to.be.true
    } else {
      expect(fakePlatform.account.infoByUser.calledOnceWithExactly('~')).to.be.true
    }

    expect(fakeRepositories.pipelineRepository.create.calledOnceWithExactly(pipeline.id, {repository: repo.id})).to.be.true
    expect(fakeRepositories.githubTarball.info.calledOnceWithExactly('my-org', 'my-repo', 'main')).to.be.true
    expect(apiPost.calledTwice).to.be.true
    for (const [index, stage] of ['production', 'staging'].entries()) {
      expect(apiPost.getCall(index).args).to.deep.equal(['/app-setups', {
        body: {
          app: {name: appSetups[index].app.name, ...(organization ? {organization} : {personal: true})},
          pipeline_coupling: {pipeline: pipeline.id, stage},
          source_blob: {url: archiveURL},
        },
      }])
    }

    expect(apiGet.calledWithExactly('/app-setups/1')).to.be.true
    expect(apiGet.calledWithExactly('/app-setups/2')).to.be.true
    expect(fakeRepositories.appLink.update.calledOnceWithExactly(stagingApp.id, settings)).to.be.true
    expect(fakeRepositories.pipelineRepository.update.called).to.equal(ci)
    if (ci) {
      expect(fakeRepositories.pipelineRepository.update.calledOnceWithExactly(pipeline.id, organization ? {ci: true, organization} : {ci: true, organization: undefined})).to.be.true
    }

    expect(openUrlStub.calledOnceWithExactly(`https://dashboard.heroku.com/pipelines/${pipeline.id}`, {prompt: false})).to.be.true
  }

  it('errors if the user is not linked to GitHub', async function () {
    fakeRepositories.account.infoWithToken.rejects(new Error('Unauthorized'))
    const {error} = await runCommand(SetupCommand, [])
    expect(error?.message).to.equal('Account not connected to GitHub.')
    expect(fakeRepositories.account.infoWithToken.calledOnceWithExactly()).to.be.true
    expect(promptStub.called).to.be.false
    expect(fakePlatform.pipeline.create.called).to.be.false
  })

  it('shows a warning when pipeline name is too long', async function () {
    const {error} = await runCommand(SetupCommand, ['super-cali-fragilistic-expialidocious'])
    expect(error?.message).to.equal('Please choose a pipeline name between 2 and 22 characters long')
    expect(fakeRepositories.account.infoWithToken.called).to.be.false
  })

  it('creates apps in the personal account with CI enabled', async function () {
    const {error, result, stderr, stdout} = await runCommand(SetupCommand, [])
    expect(error).to.be.undefined
    assertSetupCalls()
    expect(promptStub.calledTwice).to.be.true
    expect(confirmStub.callCount).to.equal(6)
    expect(result).to.deep.equal({appLink, appSetup: appSetups, pipeline})
    expect(stdout).to.equal('')
    expect(stderr).to.equal('Creating pipeline... done\nLinking to repo... done\n'
      + `Creating production and staging apps (⬢ ${pipeline.name} and ⬢ ${stagingApp.name})... done\nConfiguring pipeline... done\n`)
  })

  it('downcases capitalized pipeline names', async function () {
    promptStub.onFirstCall().resolves(repo.name)
    const {error} = await runCommand(SetupCommand, [pipeline.name.toUpperCase()])
    expect(error).to.be.undefined
    assertSetupCalls()
    expect(promptStub.calledOnce).to.be.true
    expect(confirmStub.called).to.be.true
  })

  it('does not prompt for options with the -y flag', async function () {
    const {error} = await runCommand(SetupCommand, ['--yes', pipeline.name, repo.name])
    expect(error).to.be.undefined
    expect(promptStub.called).to.be.false
    expect(confirmStub.called).to.be.false
    expect(fakeRepositories.pipelineRepository.update.calledOnceWithExactly(pipeline.id, {ci: true})).to.be.true
    expect(fakeRepositories.appLink.update.calledOnceWithExactly(stagingApp.id, settings)).to.be.true
  })

  it('creates apps in a team with CI enabled', async function () {
    const {error, result} = await runCommand(SetupCommand, ['--team', team])
    expect(error).to.be.undefined
    assertSetupCalls(team)
    expect(promptStub.calledTwice).to.be.true
    expect(confirmStub.called).to.be.true
    expect(result).to.deep.equal({appLink, appSetup: appSetups, pipeline})
  })

  it('shows error if getAppSetup returns body with setup.status === failed', async function () {
    apiGet.resolves({body: {app: prodApp, failure_message: 'status failed', status: 'failed'}})
    const {error} = await runCommand(SetupCommand, [pipeline.name, repo.name, '--team', team])
    expect(error?.message).to.contain(`Couldn't create application ${color.app(pipeline.name)}: status failed`)
    expect(fakeRepositories.appLink.update.called).to.be.false
    expect(openUrlStub.called).to.be.false
  })

  it('shows error if getAppSetup times out', async function () {
    apiGet.callsFake(async () => ({body: {app: prodApp, failure_message: 'timedout', status: apiGet.callCount <= 2 ? 'timedout' : 'failed'}}))
    const {error} = await runCommand(SetupCommand, [pipeline.name, repo.name, '--team', team])
    expect(error?.message).to.contain('timedout')
    expect(apiGet.callCount).to.be.greaterThan(2)
    expect(fakeRepositories.appLink.update.called).to.be.false
    expect(openUrlStub.called).to.be.false
  })

  it('does not update pipeline CI settings when CI is disabled', async function () {
    confirmStub.onCall(5).resolves(false)
    const {error} = await runCommand(SetupCommand, [pipeline.name, repo.name])
    expect(error).to.be.undefined
    assertSetupCalls(undefined, false)
  })

  it('preserves SDK configuration error messages without a legacy body', async function () {
    fakeRepositories.appLink.update.rejects(new Error('Cannot configure review apps'))
    const {error, stdout} = await runCommand(SetupCommand, ['--yes', pipeline.name, repo.name])
    expect(error?.message).to.equal('Cannot configure review apps')
    expect(stdout).to.equal('')
    expect(openUrlStub.called).to.be.false
  })

  it('preserves repository CI errors with a legacy body message', async function () {
    fakeRepositories.pipelineRepository.update.rejects(Object.assign(new Error('HTTP error'), {body: {message: 'Cannot enable CI'}}))
    const {error} = await runCommand(SetupCommand, ['--yes', pipeline.name, repo.name])
    expect(error?.message).to.equal('Cannot enable CI')
    expect(openUrlStub.called).to.be.false
  })

  it('preserves archive errors and does not create apps', async function () {
    const failure = new Error('Archive unavailable')
    fakeRepositories.githubTarball.info.rejects(failure)
    const {error} = await runCommand(SetupCommand, ['--yes', pipeline.name, repo.name])
    expect(error).to.equal(failure)
    expect(apiPost.called).to.be.false
    expect(fakeRepositories.appLink.update.called).to.be.false
  })
})
