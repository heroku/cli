import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Remove from '../../../../src/commands/webhooks/remove.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

type FakePlatform = {
  appWebhook: {delete: sinon.SinonStub}
  pipelineWebhook: {delete: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    appWebhook: {delete: sinon.stub()},
    pipelineWebhook: {delete: sinon.stub()},
  }
}

describe('webhooks:remove', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('removes the specified app webhook', async function () {
    fakePlatform.appWebhook.delete.resolves({})

    const {stderr, stdout} = await runCommand(Remove, ['--app', 'example-app', '99999999-9999-9999-9999-999999999999'])

    expect(stdout).to.equal('')
    expect(unwrap(stderr)).to.include('Removing webhook 99999999-9999-9999-9999-999999999999 from')
    expect(unwrap(stderr)).to.include('example-app...')
    expect(unwrap(stderr)).to.include('done')
    expect(fakePlatform.appWebhook.delete.calledOnceWithExactly('example-app', '99999999-9999-9999-9999-999999999999')).to.equal(true)
  })

  it('removes the specified pipeline webhook', async function () {
    fakePlatform.pipelineWebhook.delete.resolves({})

    const {stderr, stdout} = await runCommand(Remove, ['--pipeline', 'example-pipeline', '99999999-9999-9999-9999-999999999999'])

    expect(stdout).to.equal('')
    expect(unwrap(stderr)).to.include('Removing webhook 99999999-9999-9999-9999-999999999999 from')
    expect(unwrap(stderr)).to.include('example-pipeline...')
    expect(unwrap(stderr)).to.include('done')
    expect(fakePlatform.pipelineWebhook.delete.calledOnceWithExactly('example-pipeline', '99999999-9999-9999-9999-999999999999')).to.equal(true)
  })
})
