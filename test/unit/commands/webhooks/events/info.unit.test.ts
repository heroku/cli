import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Info from '../../../../../src/commands/webhooks/events/info.js'

type FakePlatform = {
  appWebhookEvent: {info: sinon.SinonStub}
  pipelineWebhookEvent: {info: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    appWebhookEvent: {info: sinon.stub()},
    pipelineWebhookEvent: {info: sinon.stub()},
  }
}

describe('webhooks:events:info', function () {
  let fakePlatform: FakePlatform
  const deprecationWarning = 'Warning: heroku webhooks:event:info is deprecated, please use heroku'
  const deprecationWarning2 = 'webhooks:deliveries:info'

  const event = {
    id: '99999999-9999-9999-9999-999999999999',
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

  it('lists webhooks events info for app webhooks', async function () {
    fakePlatform.appWebhookEvent.info.resolves(event)

    const {stderr, stdout} = await runCommand(Info, [
      '--app',
      'example-app',
      '99999999-9999-9999-9999-999999999999',
    ])

    expect(stderr).to.include(deprecationWarning)
    expect(stderr).to.include(deprecationWarning2)
    expect(stdout).to.contain('=== 99999999-9999-9999-9999-999999999999')
    expect(stdout).to.contain('payload: {')
    expect(stdout).to.contain('"published_at": "2016-08-31T21:55:06Z",')
    expect(stdout).to.contain('"resource": "api:release"')
    expect(stdout).to.contain('"action": "create",')
    expect(stdout).to.contain('"data": {')
    expect(stdout).to.contain('"foo": "bar"')
    expect(fakePlatform.appWebhookEvent.info.calledOnceWithExactly('example-app', '99999999-9999-9999-9999-999999999999')).to.equal(true)
  })

  it('lists webhooks events info for pipeline webhooks', async function () {
    fakePlatform.pipelineWebhookEvent.info.resolves(event)

    const {stderr, stdout} = await runCommand(Info, [
      '--pipeline',
      'example-pipeline',
      '99999999-9999-9999-9999-999999999999',
    ])

    expect(stderr).to.include(deprecationWarning)
    expect(stderr).to.include(deprecationWarning2)
    expect(stdout).to.contain('=== 99999999-9999-9999-9999-999999999999')
    expect(stdout).to.contain('payload: {')
    expect(stdout).to.contain('"published_at": "2016-08-31T21:55:06Z",')
    expect(stdout).to.contain('"resource": "api:release"')
    expect(stdout).to.contain('"action": "create",')
    expect(stdout).to.contain('"data": {')
    expect(stdout).to.contain('"foo": "bar"')
    expect(fakePlatform.pipelineWebhookEvent.info.calledOnceWithExactly('example-pipeline', '99999999-9999-9999-9999-999999999999')).to.equal(true)
  })
})
