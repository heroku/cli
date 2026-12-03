import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Remove from '../../../../src/commands/keys/remove.js'

type FakePlatform = {
  key: {removeByComment: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    key: {removeByComment: sinon.stub()},
  }
}

describe('keys:remove', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('removes an SSH key', async function () {
    fakePlatform.key.removeByComment.resolves([{comment: 'user@machine', id: '1'}])

    const {stderr, stdout} = await runCommand(Remove, ['user@machine'])

    expect(stdout).to.equal('')
    expect(stderr).to.contain('Removing user@machine SSH key... done\n')
    expect(fakePlatform.key.removeByComment.calledOnceWithExactly('user@machine')).to.equal(true)
  })

  it('propagates errors from platform', async function () {
    fakePlatform.key.removeByComment.rejects(new Error('No SSH keys on account'))

    const {error} = await runCommand(Remove, ['user@machine'])

    expect(error?.message).to.equal('No SSH keys on account')
  })
})
