import {APIClient} from '@heroku-cli/command'
import {runCommand} from '@heroku-cli/test-utils'
import {color} from '@heroku/heroku-cli-util'
import {HTTP} from '@heroku/http-call'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import {assert, restore, stub} from 'sinon'

import PipelinesDiff from '../../../../src/commands/pipelines/diff.js'

describe('pipelines:diff', function () {
  const pipeline = {generation: {name: 'cedar'}, id: '123-pipeline-456', name: 'example-pipeline'}
  const targetApp = {id: '123-target-app-456', name: 'example-staging'}
  const downstreamApp1 = {id: '123-downstream-app-1-456', name: 'example-production-eu'}
  const downstreamApp2 = {id: '123-downstream-app-2-456', name: 'example-production-us'}
  const targetCoupling = {app: targetApp, pipeline, stage: 'staging'}
  const apps = [targetApp, downstreamApp1, downstreamApp2]
  const appsWithCouplings = apps.map((app, index) => ({
    ...app,
    pipelineCoupling: {...targetCoupling, app, stage: index === 0 ? 'staging' : 'production'},
  }))
  const repo = 'heroku/example-app'
  const releaseList = stub()
  const fakePlatform = {
    app: {diff: stub(), info: stub()},
    ociImage: {info: stub()},
    pipeline: {info: stub()},
    pipelineCoupling: {infoByApp: stub(), listApps: stub()},
    release: {list: stub()},
    slug: {info: stub()},
    withOptions: stub(),
  }
  const fakeRepositories = {
    account: {infoWithToken: stub()},
    appLink: {info: stub()},
  }
  let githubGet: ReturnType<typeof stub>
  let legacyGet: ReturnType<typeof stub>
  let platformGetter: ReturnType<typeof stub>
  let repositoriesGetter: ReturnType<typeof stub>

  beforeEach(function () {
    for (const resource of Object.values(fakePlatform)) {
      if ('reset' in resource) {
        resource.reset()
      } else {
        for (const method of Object.values(resource)) method.reset()
      }
    }

    releaseList.reset()
    fakeRepositories.account.infoWithToken.reset()
    fakeRepositories.appLink.info.reset()
    fakePlatform.pipelineCoupling.infoByApp.resolves(targetCoupling)
    fakePlatform.pipeline.info.resolves(pipeline)
    fakePlatform.pipelineCoupling.listApps.resolves(appsWithCouplings)
    fakePlatform.withOptions.returns({release: {list: releaseList}})
    releaseList.resolves([])
    fakeRepositories.appLink.info.resolves({repo})
    fakeRepositories.appLink.info.withArgs(downstreamApp2.id).resolves({repo: 'heroku/some-other-app'})
    fakeRepositories.account.infoWithToken.resolves({github: {token: 'github-token'}})
    platformGetter = stub().returns(fakePlatform)
    repositoriesGetter = stub().returns(fakeRepositories)
    stub(HerokuSDK.prototype, 'platform').get(platformGetter)
    stub(HerokuSDK.prototype, 'repositories').get(repositoriesGetter)
    legacyGet = stub(APIClient.prototype, 'get').rejects(new Error('Unexpected legacy Platform HTTP'))
    stub(HTTP, 'request').rejects(new Error('Unexpected legacy repositories HTTP'))
    githubGet = stub(HTTP, 'get').rejects(new Error('GitHub comparison failed'))
  })

  afterEach(function () {
    restore()
    assert.notCalled(legacyGet)
    assert.notCalled(fakePlatform.app.info)
    assert.notCalled(fakePlatform.app.diff)
    assert.notCalled(fakePlatform.release.list)
  })

  function assertPipelineReads() {
    assert.calledOnceWithExactly(fakePlatform.pipelineCoupling.infoByApp, targetApp.name)
    assert.calledOnceWithExactly(fakePlatform.pipeline.info, pipeline.id)
    assert.calledOnceWithExactly(fakePlatform.pipelineCoupling.listApps, pipeline.id)
    assert.callOrder(fakePlatform.pipelineCoupling.infoByApp, fakePlatform.pipeline.info, fakePlatform.pipelineCoupling.listApps)
  }

  function assertAppReads() {
    assertPipelineReads()
    expect(releaseList.args).to.deep.equal(apps.map(app => [app.id]))
    expect(fakeRepositories.appLink.info.args).to.deep.equal(apps.map(app => [app.id]))
    expect(fakePlatform.withOptions.args).to.deep.equal(apps.map(() => [{headers: {Range: 'version ..; order=desc'}}]))
    assert.calledOnceWithExactly(fakeRepositories.account.infoWithToken)
    expect(platformGetter.getCalls()).to.have.length(1)
    expect(repositoriesGetter.getCalls()).to.have.length(1)
  }

  function releases(generation: 'cedar' | 'fir', hashes = ['COMMIT-HASH', 'COMMIT-HASH']) {
    fakePlatform.pipeline.info.resolves({...pipeline, generation: {name: generation}})
    const artifact = generation === 'cedar' ? 'slug' : 'oci_image'
    for (const [index, app] of apps.slice(0, 2).entries()) {
      const id = `${app.id}-artifact`
      releaseList.withArgs(app.id).resolves([
        {[artifact]: {id: 'failed-artifact'}, status: 'failed'},
        {[artifact]: {id}, status: 'succeeded'},
        {[artifact]: {id: 'older-artifact'}, status: 'succeeded'},
      ])
      fakePlatform.slug.info.withArgs(app.id, id).resolves({commit: hashes[index]})
      fakePlatform.ociImage.info.withArgs(app.id, id).resolves([{commit: hashes[index]}, {commit: 'ignored-second-image'}])
    }
  }

  function assertArtifacts(generation: 'cedar' | 'fir') {
    const expected = apps.slice(0, 2).map(app => [app.id, `${app.id}-artifact`])
    expect((generation === 'cedar' ? fakePlatform.slug.info : fakePlatform.ociImage.info).args).to.deep.equal(expected)
    assert.notCalled(generation === 'cedar' ? fakePlatform.ociImage.info : fakePlatform.slug.info)
  }

  describe('for app without a pipeline', function () {
    it('should return an error', async function () {
      fakePlatform.pipelineCoupling.infoByApp.rejects(new Error('Not found.'))
      const {error, stdout} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error?.message).to.equal(`This app (${targetApp.name}) does not seem to be a part of any pipeline`)
      expect(stdout).to.equal('')
      assert.calledOnceWithExactly(fakePlatform.pipelineCoupling.infoByApp, targetApp.name)
      assert.notCalled(fakePlatform.pipeline.info)
      assert.notCalled(fakePlatform.pipelineCoupling.listApps)
      assert.notCalled(fakeRepositories.appLink.info)
      assert.notCalled(releaseList)
    })
  })

  describe('for app with a pipeline but no downstream apps', function () {
    it('should return an error', async function () {
      fakePlatform.pipelineCoupling.listApps.resolves([appsWithCouplings[0]])
      const {error} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error?.message).to.equal(`Cannot diff ${targetApp.name} as there are no downstream apps configured`)
      assertPipelineReads()
      assert.notCalled(fakeRepositories.appLink.info)
      assert.notCalled(releaseList)
    })
  })

  describe('for invalid apps with a pipeline', function () {
    it('should return an error if the target app is not connected to GitHub', async function () {
      fakePlatform.pipelineCoupling.infoByApp.resolves({...targetCoupling, pipeline: {id: pipeline.id}})
      fakeRepositories.appLink.info.withArgs(targetApp.id).rejects(new Error('Not found.'))
      const {error} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error?.message).to.equal(`${targetApp.name} does not seem to be connected to GitHub!\nRun ${color.code(`heroku pipelines:open ${pipeline.name}`)} and "Connect to GitHub".`)
      assertPipelineReads()
      expect(releaseList.args).to.deep.equal(apps.map(app => [app.id]))
      assert.notCalled(fakeRepositories.account.infoWithToken)
    })

    it('should return an error if the target app has a release with no slug', async function () {
      releaseList.withArgs(targetApp.id).resolves([{status: 'succeeded'}])
      const {error} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error?.message).to.equal(`No release was found for ${targetApp.name}, unable to diff`)
      assertPipelineReads()
      assert.calledWithExactly(releaseList, targetApp.id)
      assert.notCalled(fakePlatform.slug.info)
      assert.notCalled(fakePlatform.ociImage.info)
      assert.notCalled(fakeRepositories.account.infoWithToken)
    })

    it('should return an error if the target app has no release', async function () {
      const {error} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error?.message).to.equal(`No release was found for ${targetApp.name}, unable to diff`)
      assertPipelineReads()
      expect(releaseList.args).to.deep.equal(apps.map(app => [app.id]))
      assert.notCalled(fakePlatform.slug.info)
      assert.notCalled(fakePlatform.ociImage.info)
      assert.notCalled(fakeRepositories.account.infoWithToken)
    })
  })

  for (const generation of ['cedar', 'fir'] as const) {
    describe(`for valid ${generation === 'cedar' ? 'Cedar' : 'Fir'} apps with a pipeline`, function () {
      it('should not compare apps if up to date NOR if repo differs', async function () {
        releases(generation)
        const {error, result, stdout} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
        expect(error).to.equal(undefined)
        expect(stdout).to.equal(`\n⬢ ${targetApp.name} is up to date with ⬢ ${downstreamApp1.name}\n\n⬢ ${targetApp.name} was not compared to ⬢ ${downstreamApp2.name} as ⬢ ${downstreamApp2.name} is not connected to the same GitHub repo as ⬢ ${targetApp.name}\n`)
        expect(result).to.deep.equal({
          downstream: [
            {hash: 'COMMIT-HASH', name: downstreamApp1.name, repo},
            {hash: undefined, name: downstreamApp2.name, repo: 'heroku/some-other-app'},
          ],
          pipeline: {...pipeline, generation: {name: generation}},
          target: {hash: 'COMMIT-HASH', name: targetApp.name, repo},
        })
        assertAppReads()
        assertArtifacts(generation)
        assert.notCalled(githubGet)
      })

      it('should handle non-200 responses from GitHub', async function () {
        releases(generation, ['hash-1', 'hash-2'])
        const {error, stdout} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
        expect(error).to.equal(undefined)
        expect(stdout).to.contain(`\n⬢ ${targetApp.name} was not compared to ⬢ ${downstreamApp1.name} because we were unable to perform a diff\nare you sure you have pushed your latest commits to GitHub?\n`)
        assertAppReads()
        assertArtifacts(generation)
        assert.calledOnce(githubGet)
        expect(githubGet.firstCall.args[0]).to.equal(`https://api.github.com/repos/${repo}/compare/hash-2...hash-1`)
        expect(githubGet.firstCall.args[1].headers).to.include({
          authorization: 'token github-token',
          'Content-Type': 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        })
        expect(githubGet.firstCall.args[1].headers['user-agent']).to.be.a('string').and.not.equal('')
      })
    })
  }

  for (const hasRelease of [true, false]) {
    it(`normalizes a null downstream repo with ${hasRelease ? 'a release' : 'no release'}`, async function () {
      releases('cedar')
      fakeRepositories.appLink.info.withArgs(downstreamApp1.id).resolves({repo: null})
      if (!hasRelease) releaseList.withArgs(downstreamApp1.id).resolves([])
      const {error, result, stdout} = await runCommand<Awaited<ReturnType<PipelinesDiff['run']>>>(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error).to.equal(undefined)
      expect(result?.downstream[0]).to.deep.equal({hash: hasRelease ? 'COMMIT-HASH' : undefined, name: downstreamApp1.name, repo: undefined})
      expect(stdout).to.contain(`\n⬢ ${targetApp.name} was not compared to ⬢ ${downstreamApp1.name} as ⬢ ${downstreamApp1.name} is not connected to GitHub\n`)
      assertAppReads()
      assert.notCalled(githubGet)
    })
  }

  it('renders successful GitHub comparisons in downstream order', async function () {
    releases('cedar', ['hash-1', 'hash-2'])
    fakeRepositories.appLink.info.withArgs(downstreamApp2.id).resolves({repo})
    releaseList.withArgs(downstreamApp2.id).resolves([{slug: {id: 'third-slug'}, status: 'succeeded'}])
    fakePlatform.slug.info.withArgs(downstreamApp2.id, 'third-slug').resolves({commit: 'hash-3'})
    githubGet.resolves({
      body: {
        ahead_by: 2,
        commits: [
          {commit: {author: {date: '2026-11-20', name: 'First'}, message: 'First commit\nbody'}, sha: '123456789'},
          {commit: {author: {date: '2026-11-21', name: 'Second'}, message: 'Second commit'}, sha: 'abcdefghi'},
        ],
      },
    })
    const {error, stdout} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
    expect(error).to.equal(undefined)
    expect(githubGet.args.map((args: Parameters<typeof HTTP.get>) => args[0])).to.deep.equal([
      `https://api.github.com/repos/${repo}/compare/hash-2...hash-1`,
      `https://api.github.com/repos/${repo}/compare/hash-3...hash-1`,
    ])
    expect(stdout).to.contain(`${targetApp.name} is ahead of ⬢ ${downstreamApp1.name} by 2 commits`)
    expect(stdout).to.contain(`${targetApp.name} is ahead of ⬢ ${downstreamApp2.name} by 2 commits`)
    expect(stdout.indexOf('abcdefg')).to.be.lessThan(stdout.indexOf('1234567'))
    expect(stdout).not.to.contain('body')
    expect(stdout).to.contain(`https://github.com/${repo}/compare/hash-2...hash-1`)
    assertAppReads()
  })

  for (const stage of [undefined, 'review', 'production']) {
    it(`rejects unsupported source stage ${stage}`, async function () {
      fakePlatform.pipelineCoupling.infoByApp.resolves({...targetCoupling, stage})
      const {error} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error?.message).to.equal(`Unable to diff ${targetApp.name}`)
      assertPipelineReads()
      assert.notCalled(releaseList)
      assert.notCalled(fakeRepositories.account.infoWithToken)
    })
  }

  it('compares development to staging only', async function () {
    fakePlatform.pipelineCoupling.infoByApp.resolves({...targetCoupling, stage: 'development'})
    fakePlatform.pipelineCoupling.listApps.resolves([
      {...appsWithCouplings[1], pipelineCoupling: {...appsWithCouplings[1].pipelineCoupling, stage: 'staging'}},
      appsWithCouplings[2],
    ])
    releases('cedar')
    const {error, stdout} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
    expect(error).to.equal(undefined)
    expect(stdout).to.equal(`\n⬢ ${targetApp.name} is up to date with ⬢ ${downstreamApp1.name}\n`)
    expect(releaseList.args).to.deep.equal(apps.slice(0, 2).map(app => [app.id]))
  })

  for (const failure of ['repository', 'release', 'slug', 'ociImage'] as const) {
    it(`soft-fails downstream ${failure} lookup`, async function () {
      releases(failure === 'ociImage' ? 'fir' : 'cedar')
      if (failure === 'repository') {
        fakeRepositories.appLink.info.withArgs(downstreamApp1.id).rejects(new Error('Unavailable'))
      } else if (failure === 'release') {
        releaseList.withArgs(downstreamApp1.id).rejects(new Error('Unavailable'))
      } else {
        fakePlatform[failure].info.withArgs(downstreamApp1.id, `${downstreamApp1.id}-artifact`).rejects(new Error('Unavailable'))
      }

      const {error, stdout} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error).to.equal(undefined)
      expect(stdout).to.contain(failure === 'repository' ? 'is not connected to GitHub' : 'does not have any releases')
      assertAppReads()
      assert.notCalled(githubGet)
    })
  }

  for (const boundary of ['pipeline', 'apps', 'account'] as const) {
    it(`propagates ${boundary} lookup failures`, async function () {
      releases('cedar')
      const failure = new Error(`${boundary} unavailable`)
      const method = boundary === 'pipeline' ? fakePlatform.pipeline.info : (boundary === 'apps' ? fakePlatform.pipelineCoupling.listApps : fakeRepositories.account.infoWithToken)
      method.rejects(failure)
      const {error, stdout} = await runCommand(PipelinesDiff, [`--app=${targetApp.name}`])
      expect(error).to.equal(failure)
      expect(stdout).to.equal('')
      assert.notCalled(githubGet)
    })
  }
})
