import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Clear from '../../../../src/commands/keys/clear.js'

type FakePlatform = {
  key: {clear: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    key: {clear: sinon.stub()},
  }
}

describe('keys:clear', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('removes all SSH keys', async function () {
    fakePlatform.key.clear.resolves([{id: 1}, {id: 2}])
    const {stderr, stdout} = await runCommand(Clear, [])

    expect('').to.equal(stdout)
    expect(stderr).to.contain('Removing all SSH keys... done\n')
    expect(fakePlatform.key.clear.calledOnce).to.equal(true)
  })
})
