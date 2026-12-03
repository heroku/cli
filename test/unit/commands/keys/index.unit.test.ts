import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Keys from '../../../../src/commands/keys/index.js'

type FakePlatform = {
  key: {list: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    key: {list: sinon.stub()},
  }
}

describe('heroku keys', function () {
  const PUBLIC_KEY = 'ssh-rsa AAAAB3NzxCXXXXXXXXXXXXXXXXXXXV7iHuYrZxd user@machine'
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('warns if no keys', async function () {
    fakePlatform.key.list.resolves([])

    const {stderr, stdout} = await runCommand(Keys, [])

    expect(stdout).to.equal('')
    expect(stderr).to.contain('Warning: You have no SSH keys.\n')
  })

  it('shows ssh keys', async function () {
    fakePlatform.key.list.resolves([
      {email: 'user@example.com', public_key: PUBLIC_KEY},
    ])

    const {stderr, stdout} = await runCommand(Keys, [])

    expect(stdout).to.equal(`=== user@example.com keys

ssh-rsa AAAAB3NzxC...V7iHuYrZxd user@machine
`)
    expect(stderr).to.equal('')
    expect(fakePlatform.key.list.calledOnce).to.equal(true)
  })

  it('shows ssh keys as json', async function () {
    fakePlatform.key.list.resolves([
      {email: 'user@example.com', public_key: PUBLIC_KEY},
    ])

    const {stderr, stdout} = await runCommand(Keys, ['--json'])

    expect(JSON.parse(stdout)).to.deep.equal([{email: 'user@example.com', public_key: PUBLIC_KEY}])
    expect(stderr).to.equal('')
  })

  it('shows full SSH keys', async function () {
    fakePlatform.key.list.resolves([
      {email: 'user@example.com', public_key: PUBLIC_KEY},
    ])

    const {stderr, stdout} = await runCommand(Keys, ['--long'])

    expect(stdout).to.equal(`=== user@example.com keys

${PUBLIC_KEY}
`)
    expect(stderr).to.equal('')
  })
})
