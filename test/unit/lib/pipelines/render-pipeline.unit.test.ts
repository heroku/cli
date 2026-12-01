import type {APIClient} from '@heroku-cli/command'
import type * as Heroku from '@heroku-cli/schema'
import type {HerokuSDK} from '@heroku/sdk'
import type {AppWithPipelineCoupling} from '@heroku/sdk/resources/platform/pipeline/coupling'
import type * as sinon from 'sinon'

import {color, hux} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core/ux'
import {expect} from 'chai'
import {restore, stub} from 'sinon'

import renderPipeline from '../../../../src/lib/pipelines/render-pipeline.js'

describe('renderPipeline', function () {
  let heroku: APIClient
  let info: sinon.SinonStub
  let platform: HerokuSDK['platform']
  let stdout: sinon.SinonStub
  const pipeline = {name: 'example-pipeline', owner: {id: 'owner-id', type: 'team'}} as Heroku.Pipeline
  const apps = [
    {name: 'production-app', owner: {email: 'other@example.com', id: 'other-id'}, pipelineCoupling: {stage: 'production'}},
    {name: 'staging-app', owner: {email: 'example-team@herokumanager.com', id: 'owner-id'}, pipelineCoupling: {stage: 'staging'}},
    {name: 'review-app', pipelineCoupling: {stage: 'review'}},
    {name: 'z-development-app', pipelineCoupling: {stage: 'development'}},
    {name: 'a-development-app', pipelineCoupling: {stage: 'development'}},
  ] as AppWithPipelineCoupling[]

  beforeEach(function () {
    heroku = {get: stub().resolves({body: {name: 'legacy-team'}})} as unknown as APIClient
    info = stub().resolves({name: 'sdk-team'})
    platform = {team: {info}} as unknown as HerokuSDK['platform']
    stdout = stub(ux, 'stdout')
  })

  afterEach(function () {
    restore()
  })

  it('threads the fifth platform argument while keeping fourth-argument options and output order', async function () {
    const warn = stub(ux, 'warn')
    await renderPipeline(heroku, pipeline, apps, {showOwnerWarning: true, withOwners: true}, platform)

    expect(info.calledOnceWithExactly('owner-id')).to.equal(true)
    expect((heroku.get as sinon.SinonStub).called).to.equal(false)
    expect(stdout.firstCall.args).to.deep.equal([hux.styledHeader(color.pipeline(pipeline.name!))])
    expect(stdout.secondCall.args).to.deep.equal([`owner: ${color.team('sdk-team')} (team)`])
    expect(stdout.thirdCall.args).to.deep.equal([''])
    const table = stdout.getCall(3).args[0] as string
    const names = ['a-development-app', 'z-development-app', 'review-app', 'staging-app', 'production-app']
    expect(names.map(name => table.indexOf(name))).to.deep.equal(names.map(name => table.indexOf(name)).sort((a, b) => a - b))
    for (const name of names) expect(table).to.contain(name)
    for (const header of ['app name', 'stage', 'owner']) expect(table).to.contain(header)
    expect(table).to.contain(`${color.team('example-team')} (team)`)
    expect(table).to.contain(color.user('other@example.com'))
    expect(warn.calledOnce).to.equal(true)
    expect(warn.firstCall.args[0]).to.equal(`Some apps in this pipeline do not belong to ${color.team(`${color.team('sdk-team')} (team)`)}.\n\nAll apps in a pipeline must have the same owner as the pipeline owner.\nTransfer these apps or change the pipeline owner in pipeline settings.\nSee ${color.info('https://devcenter.heroku.com/articles/pipelines')} for more info.`)
  })

  it('preserves the legacy default options and team response body', async function () {
    const warn = stub(ux, 'warn')
    await renderPipeline(heroku, pipeline, [])
    expect(stdout.secondCall.args).to.deep.equal([`owner: ${color.team('legacy-team')} (team)`])
    expect((heroku.get as sinon.SinonStub).calledOnceWithExactly('/teams/owner-id')).to.equal(true)
    expect(warn.called).to.equal(false)
  })
})
