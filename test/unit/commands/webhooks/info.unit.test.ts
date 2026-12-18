import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Info from '../../../../src/commands/webhooks/info.js'

type FakePlatform = {
  appWebhook: {info: sinon.SinonStub}
  pipelineWebhook: {info: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    appWebhook: {info: sinon.stub()},
    pipelineWebhook: {info: sinon.stub()},
  }
}

describe('webhooks:info', function () {
  let fakePlatform: FakePlatform

  const webhook = {
    id: '99999999-9999-9999-9999-999999999999',
    include: ['foo', 'bar'],
    level: 'notify',
    url: 'http://foobar.com',
  }

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('displays info for a given app webhook', async function () {
    fakePlatform.appWebhook.info.resolves(webhook)

    const {stderr, stdout} = await runCommand(Info, ['--app', 'example-app', '99999999-9999-9999-9999-999999999999'])

    expect(stderr).to.equal('')
    expect(stdout).to.contain('=== 99999999-9999-9999-9999-999999999999')
    expect(stdout).to.contain('Include:    foo,bar')
    expect(stdout).to.contain('Level:      notify')
    expect(stdout).to.contain('URL:        http://foobar.com')
    expect(stdout).to.contain('Webhook ID: 99999999-9999-9999-9999-999999999999')
    expect(fakePlatform.appWebhook.info.calledOnceWithExactly('example-app', '99999999-9999-9999-9999-999999999999')).to.equal(true)
  })

  it('displays info for a given pipeline webhook', async function () {
    fakePlatform.pipelineWebhook.info.resolves(webhook)

    const {stderr, stdout} = await runCommand(Info, ['--pipeline', 'example-pipeline', '99999999-9999-9999-9999-999999999999'])

    expect(stderr).to.equal('')
    expect(stdout).to.contain('=== 99999999-9999-9999-9999-999999999999')
    expect(stdout).to.contain('Include:    foo,bar')
    expect(stdout).to.contain('Level:      notify')
    expect(stdout).to.contain('URL:        http://foobar.com')
    expect(stdout).to.contain('Webhook ID: 99999999-9999-9999-9999-999999999999')
    expect(fakePlatform.pipelineWebhook.info.calledOnceWithExactly('example-pipeline', '99999999-9999-9999-9999-999999999999')).to.equal(true)
  })
})
