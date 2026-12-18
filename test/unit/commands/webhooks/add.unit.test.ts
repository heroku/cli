import {runCommand} from '@heroku-cli/test-utils'
import {HerokuApiClient} from '@heroku/heroku-fetch'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Add from '../../../../src/commands/webhooks/add.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

describe('webhooks:add', function () {
  let api: sinon.SinonStub

  beforeEach(function () {
    api = sinon.stub(HerokuApiClient.prototype, 'post')
  })

  afterEach(function () {
    sinon.restore()
  })

  it('adds a specific app webhook', async function () {
    api.resolves({headers: {get: () => null}, json: async () => ({})})

    const {stderr, stdout} = await runCommand(Add, [
      '--app',
      'example-app',
      '--include',
      'foo,bar',
      '--secret',
      '1234',
      '--level',
      'notify',
      '--url',
      'http://foobar.com',
    ])

    expect(stdout.trim()).to.equal('')
    expect(unwrap(stderr)).to.include('Adding webhook to ⬢ example-app... done')
    expect(api.calledOnceWithExactly(
      '/apps/example-app/webhooks',
      {
        authorization: undefined,
        include: ['foo', 'bar'],
        level: 'notify',
        secret: '1234',
        url: 'http://foobar.com',
      },
      {headers: {Accept: 'application/vnd.heroku+json; version=3.sdk'}},
    )).to.equal(true)
  })

  it('adds a specific pipeline webhook', async function () {
    api.resolves({headers: {get: () => null}, json: async () => ({})})

    const {stderr, stdout} = await runCommand(Add, [
      '--pipeline',
      'example-pipeline',
      '--include',
      'foo,bar',
      '--secret',
      '1234',
      '--level',
      'notify',
      '--url',
      'http://foobar.com',
    ])

    expect(stdout).to.equal('')
    expect(unwrap(stderr)).to.include('Adding webhook to example-pipeline...')
    expect(unwrap(stderr)).to.include('done')
    expect(api.calledOnceWithExactly(
      '/pipelines/example-pipeline/webhooks',
      {
        authorization: undefined,
        include: ['foo', 'bar'],
        level: 'notify',
        secret: '1234',
        url: 'http://foobar.com',
      },
      {headers: {Accept: 'application/vnd.heroku+json; version=3.sdk'}},
    )).to.equal(true)
  })

  it('adds a specific pipeline webhook with secret in header', async function () {
    api.resolves({headers: {get: (name: string) => (name === 'heroku-webhook-secret' ? '1234' : null)}, json: async () => ({})})

    const {stderr, stdout} = await runCommand(Add, [
      '--pipeline',
      'example-pipeline',
      '--include',
      'foo,bar',
      '--level',
      'notify',
      '--url',
      'http://foobar.com',
    ])

    expect(stdout).to.contain('=== Webhooks Signing Secret')
    expect(stdout).to.contain('1234')
    expect(unwrap(stderr)).to.contain('Adding webhook to example-pipeline... done')
  })
})
