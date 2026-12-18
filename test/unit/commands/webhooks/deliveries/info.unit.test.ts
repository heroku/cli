import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Info from '../../../../../src/commands/webhooks/deliveries/info.js'

type FakePlatform = {
  appWebhookDelivery: {info: sinon.SinonStub}
  appWebhookEvent: {info: sinon.SinonStub}
  pipelineWebhookDelivery: {info: sinon.SinonStub}
  pipelineWebhookEvent: {info: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    appWebhookDelivery: {info: sinon.stub()},
    appWebhookEvent: {info: sinon.stub()},
    pipelineWebhookDelivery: {info: sinon.stub()},
    pipelineWebhookEvent: {info: sinon.stub()},
  }
}

describe('webhooks:deliveries:info', function () {
  let fakePlatform: FakePlatform

  const delivery = {
    event: {
      id: '88888888-8888-8888-8888-888888888888',
    },
    id: '99999999-9999-9999-9999-999999999999',
    status: 'pending',
    webhook: {
      id: '77777777-7777-7777-7777-777777777777',
    },
  }

  const event = {
    id: '88888888-8888-8888-8888-888888888888',
    payload: {
      action: 'create',
      data: {
        foo: 'bar',
      },
      published_at: '2016-08-31T21:55:06Z',
      resource: 'api:release',
    },
  }

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('shows an app webhook delivery', async function () {
    fakePlatform.appWebhookDelivery.info.resolves(delivery)
    fakePlatform.appWebhookEvent.info.resolves(event)

    const {stderr, stdout} = await runCommand(Info, [
      '--app',
      'example-app',
      '99999999-9999-9999-9999-999999999999',
    ])

    expect(stderr).to.equal('')
    expect(stdout).to.contain('=== 99999999-9999-9999-9999-999999999999')
    expect(stdout).to.contain('Event:   88888888-8888-8888-8888-888888888888')
    expect(stdout).to.contain('Status:  pending')
    expect(stdout).to.contain('Webhook: 77777777-7777-7777-7777-777777777777')
    expect(stdout).to.contain('=== Event Payload')
    expect(stdout).to.contain('"published_at": "2016-08-31T21:55:06Z",')
    expect(stdout).to.contain('"resource": "api:release"')
    expect(stdout).to.contain('"action": "create",')
    expect(stdout).to.contain('"data": {')
    expect(stdout).to.contain('"foo": "bar"')
    expect(fakePlatform.appWebhookDelivery.info.calledOnceWithExactly('example-app', '99999999-9999-9999-9999-999999999999')).to.equal(true)
    expect(fakePlatform.appWebhookEvent.info.calledOnceWithExactly('example-app', '88888888-8888-8888-8888-888888888888')).to.equal(true)
  })

  it('shows a pipeline webhook delivery ', async function () {
    fakePlatform.pipelineWebhookDelivery.info.resolves(delivery)
    fakePlatform.pipelineWebhookEvent.info.resolves(event)

    const {stderr, stdout} = await runCommand(Info, [
      '--pipeline',
      'example-pipeline',
      '99999999-9999-9999-9999-999999999999',
    ])

    expect(stderr).to.equal('')
    expect(stdout).to.contain('=== 99999999-9999-9999-9999-999999999999')
    expect(stdout).to.contain('Event:   88888888-8888-8888-8888-888888888888')
    expect(stdout).to.contain('Status:  pending')
    expect(stdout).to.contain('Webhook: 77777777-7777-7777-7777-777777777777')
    expect(stdout).to.contain('=== Event Payload')
    expect(stdout).to.contain('"published_at": "2016-08-31T21:55:06Z",')
    expect(stdout).to.contain('"resource": "api:release"')
    expect(stdout).to.contain('"action": "create",')
    expect(stdout).to.contain('"data": {')
    expect(stdout).to.contain('"foo": "bar"')
    expect(fakePlatform.pipelineWebhookDelivery.info.calledOnceWithExactly('example-pipeline', '99999999-9999-9999-9999-999999999999')).to.equal(true)
    expect(fakePlatform.pipelineWebhookEvent.info.calledOnceWithExactly('example-pipeline', '88888888-8888-8888-8888-888888888888')).to.equal(true)
  })
})
