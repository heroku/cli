import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import {restore, SinonStub, stub} from 'sinon'

import DomainsRemove from '../../../../src/commands/domains/remove.js'
import {wwwDomain} from '../../../fixtures/domains/fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  domain: {delete: SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    domain: {delete: stub()},
  }
}

describe('domains:remove', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    restore()
  })

  it('removes a single domain provided by an argument', async function () {
    fakePlatform.domain.delete.resolves({})

    const {stderr} = await runCommand(DomainsRemove, ['example.com', '--app', 'myapp'])

    expect(stderr).to.contain('Removing example.com from ⬢ myapp... done')
    expect(fakePlatform.domain.delete.calledOnceWithExactly('myapp', 'example.com')).to.equal(true)
  })

  describe('--json', function () {
    it('returns the removed domain', async function () {
      fakePlatform.domain.delete.resolves(wwwDomain)

      await expectJsonSnapshot(this, DomainsRemove, ['www.example.com', '--app', 'myapp'])
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.domain.delete.rejects(new Error("Couldn't find that domain."))

      await expectJsonError(DomainsRemove, ['www.example.com', '--app', 'myapp'], "Couldn't find that domain.")
    })
  })
})
