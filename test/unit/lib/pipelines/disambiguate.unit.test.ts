import type {APIClient} from '@heroku-cli/command'
import type {HerokuSDK} from '@heroku/sdk'
import type {Pipeline} from '@heroku/types/3.sdk'
import type * as sinon from 'sinon'

import {pipelineExtensions} from '@heroku/sdk/extensions/platform'
import {PipelineAmbiguousError, PipelineNotFoundError} from '@heroku/sdk/resources/platform/pipeline'
import {Errors} from '@oclif/core'
import {expect} from 'chai'
import inquirer from 'inquirer'
import nock from 'nock'
import {restore, spy, stub} from 'sinon'

import disambiguate from '../../../../src/lib/pipelines/disambiguate.js'
import {createSDK} from '../../../../src/lib/sdk.js'
import {getHerokuAPI} from '../../../helpers/test-instances.js'

type ResolverPlatform = HerokuSDK<readonly [typeof pipelineExtensions]>['platform']

const pipeline = {
  created_at: '2026-01-01T00:00:00Z',
  id: '123e4567-e89b-12d3-a456-426655440000',
  name: 'example-pipeline',
} satisfies Pipeline
const otherPipeline = {...pipeline, created_at: '2026-02-01T00:00:00Z', id: 'another-id'}

describe('pipelines disambiguate', function () {
  let heroku: APIClient
  let info: sinon.SinonStub
  let resolve: sinon.SinonStub
  let platform: ResolverPlatform

  beforeEach(function () {
    heroku = {request: stub().resolves({body: [otherPipeline]})} as unknown as APIClient
    info = stub().resolves(pipeline)
    resolve = stub().resolves(pipeline)
    platform = {pipeline: {info, resolve}} as unknown as ResolverPlatform
  })

  afterEach(function () {
    restore()
  })

  it('resolves names with the injected platform and returns the SDK record unchanged', async function () {
    expect(await disambiguate(heroku, pipeline.name, platform)).to.equal(pipeline)
    expect(resolve.calledOnceWithExactly(pipeline.name, {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.equal(true)
    expect(info.called).to.equal(false)
    expect((heroku.request as sinon.SinonStub).called).to.equal(false)
  })

  it('preserves the name lookup Accept on the SDK wire without changing UUID requests', async function () {
    heroku = await getHerokuAPI()
    const request = spy(heroku, 'request')
    const fetch = stub(globalThis, 'fetch').resolves(new Response(JSON.stringify([pipeline]), {
      headers: {'Content-Type': 'application/json'},
    }))
    const sdk = createSDK(heroku, {
      clientOptionsByService: {platform: {baseUrl: 'https://api.heroku.com'}},
      extensions: [pipelineExtensions] as const,
    })

    expect(await disambiguate(heroku, pipeline.name, sdk.platform)).to.deep.equal(pipeline)
    const nameRequest = fetch.firstCall.args[0] as Request
    expect(nameRequest.method).to.equal('GET')
    expect(nameRequest.url).to.equal('https://api.heroku.com/pipelines?eq%5Bname%5D=example-pipeline')
    expect(nameRequest.headers.get('Accept')).to.equal('application/vnd.heroku+json; version=3.pipelines')

    fetch.resolves(new Response(JSON.stringify(pipeline), {headers: {'Content-Type': 'application/json'}}))
    expect(await disambiguate(heroku, pipeline.id, sdk.platform)).to.deep.equal(pipeline)
    const uuidRequest = fetch.secondCall.args[0] as Request
    expect(uuidRequest.method).to.equal('GET')
    expect(uuidRequest.url).to.equal(`https://api.heroku.com/pipelines/${pipeline.id}`)
    expect(uuidRequest.headers.get('Accept')).to.equal('application/vnd.heroku+json; version=3.sdk')
    expect(fetch.calledTwice).to.equal(true)
    expect(request.called).to.equal(false)
  })

  it('fetches UUIDs with injected info without resolving or constructing another SDK', async function () {
    heroku = await getHerokuAPI()
    const request = spy(heroku, 'request')
    nock('https://api.heroku.com').get(`/pipelines/${pipeline.id}`).reply(200, otherPipeline)
    expect(await disambiguate(heroku, pipeline.id, platform)).to.equal(pipeline)
    expect(info.calledOnceWithExactly(pipeline.id)).to.equal(true)
    expect(resolve.called).to.equal(false)
    expect(request.called).to.equal(false)
  })

  it('maps only SDK name not-found errors to the exact legacy message', async function () {
    resolve.rejects(new PipelineNotFoundError(pipeline.name))
    await disambiguate(heroku, pipeline.name, platform).then(
      () => expect.fail('expected pipeline resolution to fail'),
      error => {
        expect(error.constructor).to.equal(Error)
        expect(error.message).to.equal('Pipeline not found')
      },
    )
  })

  it('passes SDK UUID not-found errors through unchanged', async function () {
    heroku = await getHerokuAPI()
    nock('https://api.heroku.com').get(`/pipelines/${pipeline.id}`).reply(200, otherPipeline)
    const error = new PipelineNotFoundError(pipeline.id)
    info.rejects(error)
    await expect(disambiguate(heroku, pipeline.id, platform)).to.be.rejectedWith(error)
  })

  for (const message of ['network failure', 'unauthorized', 'Pipeline not found']) {
    it(`passes non-resolver errors through unchanged: ${message}`, async function () {
      const error = new Error(message)
      error.name = 'PipelineNotFoundError'
      resolve.rejects(error)
      await disambiguate(heroku, pipeline.name, platform).then(
        () => expect.fail('expected pipeline resolution to fail'),
        error_ => expect(error_).to.equal(error),
      )
    })
  }

  it('prompts with SDK ambiguous matches in order, using existing date labels', async function () {
    const matches = [pipeline, otherPipeline]
    resolve.rejects(new PipelineAmbiguousError(pipeline.name, matches))
    const prompt = stub(inquirer, 'prompt').resolves({pipeline: otherPipeline})

    expect(await disambiguate(heroku, pipeline.name, platform)).to.equal(otherPipeline)
    expect(prompt.calledOnceWithExactly([{
      choices: matches.map(value => ({name: new Date(value.created_at).toString(), value})),
      message: `Which ${pipeline.name} pipeline?`,
      name: 'pipeline',
      type: 'list',
    }])).to.equal(true)
  })

  it('rejects an empty SDK ambiguous selection with the exact CLI error', async function () {
    resolve.rejects(new PipelineAmbiguousError(pipeline.name, [pipeline, otherPipeline]))
    stub(inquirer, 'prompt').resolves({})
    await disambiguate(heroku, pipeline.name, platform).then(
      () => expect.fail('expected selection to fail'),
      error => {
        expect(error).to.be.instanceOf(Errors.CLIError)
        expect(error.message).to.equal('Must pick a pipeline')
      },
    )
  })

  it('preserves legacy name request shape and single result', async function () {
    const request = heroku.request as sinon.SinonStub
    request.resolves({body: [pipeline]})
    expect(await disambiguate(heroku, pipeline.name)).to.equal(pipeline)
    expect(request.calledOnceWithExactly(`/pipelines?eq[name]=${pipeline.name}`, {
      headers: {Accept: 'application/vnd.heroku+json; version=3.pipelines'},
      method: 'GET',
    })).to.equal(true)
  })

  it('preserves the legacy name not-found error', async function () {
    (heroku.request as sinon.SinonStub).resolves({body: []})
    await expect(disambiguate(heroku, pipeline.name)).to.be.rejectedWith('Pipeline not found')
  })

  it('preserves legacy query interpolation for reserved characters in names', async function () {
    const name = 'example pipeline+&other=value/%?#[]'
    const request = heroku.request as sinon.SinonStub
    request.resolves({body: [pipeline]})

    expect(await disambiguate(heroku, name)).to.equal(pipeline)
    expect(request.calledOnceWithExactly('/pipelines?eq[name]=example pipeline+&other=value/%?#[]', {
      headers: {Accept: 'application/vnd.heroku+json; version=3.pipelines'},
      method: 'GET',
    })).to.equal(true)
  })

  it('uses the same chooser for legacy ambiguous names', async function () {
    (heroku.request as sinon.SinonStub).resolves({body: [pipeline, otherPipeline]})
    const prompt = stub(inquirer, 'prompt').resolves({pipeline})
    expect(await disambiguate(heroku, pipeline.name)).to.equal(pipeline)
    expect(prompt.firstCall.args[0]).to.deep.equal([{
      choices: [pipeline, otherPipeline].map(value => ({name: new Date(value.created_at).toString(), value})),
      message: `Which ${pipeline.name} pipeline?`,
      name: 'pipeline',
      type: 'list',
    }])
  })

  it('preserves the legacy empty-selection CLI error', async function () {
    (heroku.request as sinon.SinonStub).resolves({body: [pipeline, otherPipeline]})
    stub(inquirer, 'prompt').resolves({})
    await expect(disambiguate(heroku, pipeline.name)).to.be.rejectedWith(Errors.CLIError, 'Must pick a pipeline')
  })

  it('preserves the legacy UUID SDK lookup', async function () {
    const api = nock('https://api.heroku.com')
      .get(`/pipelines/${pipeline.id}`)
      .reply(200, pipeline)
    expect(await disambiguate(await getHerokuAPI(), pipeline.id)).to.deep.equal(pipeline)
    api.done()
  })
})
