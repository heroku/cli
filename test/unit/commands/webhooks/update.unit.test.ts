import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Update from '../../../../src/commands/webhooks/update.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

type FakePlatform = {
  appWebhook: {update: sinon.SinonStub}
  pipelineWebhook: {update: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    appWebhook: {update: sinon.stub()},
    pipelineWebhook: {update: sinon.stub()},
  }
}

describe('webhooks:update', function () {
  let fakePlatform: FakePlatform

  const body = {
    include: ['foo', 'bar'],
    level: 'notify',
    secret: '1234',
    url: 'http://foobar.com',
  }

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('updates app webhooks', async function () {
    fakePlatform.appWebhook.update.resolves({})

    const {stderr, stdout} = await runCommand(Update, [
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
      '99999999-9999-9999-9999-999999999999',
    ])

    expect(stdout).to.equal('')
    expect(unwrap(stderr)).to.include('Updating webhook 99999999-9999-9999-9999-999999999999 for')
    expect(unwrap(stderr)).to.include('example-app...')
    expect(unwrap(stderr)).to.include('done')
    expect(fakePlatform.appWebhook.update.calledOnceWithExactly('example-app', '99999999-9999-9999-9999-999999999999', body)).to.equal(true)
  })

  it('updates pipelines webhooks', async function () {
    fakePlatform.pipelineWebhook.update.resolves({})

    const {stderr, stdout} = await runCommand(Update, [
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
      '99999999-9999-9999-9999-999999999999',
    ])

    expect(stdout).to.equal('')
    expect(unwrap(stderr)).to.include('Updating webhook 99999999-9999-9999-9999-999999999999 for')
    expect(unwrap(stderr)).to.include('example-pipeline...')
    expect(unwrap(stderr)).to.include('done')
    expect(fakePlatform.pipelineWebhook.update.calledOnceWithExactly('example-pipeline', '99999999-9999-9999-9999-999999999999', body)).to.equal(true)
  })
})
