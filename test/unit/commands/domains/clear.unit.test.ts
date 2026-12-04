import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import {restore, SinonStub, stub} from 'sinon'

import DomainsClear from '../../../../src/commands/domains/clear.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  domain: {clear: SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    domain: {clear: stub()},
  }
}

describe('domains:clear', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    restore()
  })

  it('clears domains all domains', async function () {
    fakePlatform.domain.clear.resolves({})

    const {stderr} = await runCommand(DomainsClear, ['--app', 'myapp'])

    expect(stderr).to.contain('Removing all domains from ⬢ myapp... done')
    expect(fakePlatform.domain.clear.calledOnceWithExactly('myapp')).to.equal(true)
  })

  describe('--json', function () {
    it('returns the app it cleared', async function () {
      fakePlatform.domain.clear.resolves()

      await expectJsonSnapshot(this, DomainsClear, ['--app', 'myapp'])
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.domain.clear.rejects(new Error("Couldn't find that app."))

      await expectJsonError(DomainsClear, ['--app', 'myapp'], "Couldn't find that app.")
    })
  })
})
