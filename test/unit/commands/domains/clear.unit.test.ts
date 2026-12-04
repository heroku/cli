import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {DomainsClearError} from '@heroku/sdk/extensions/platform'
import {expect} from 'chai'
import {restore, SinonStub, stub} from 'sinon'

import DomainsClear from '../../../../src/commands/domains/clear.js'
import {apexDomain, wwwDomain} from '../../../fixtures/domains/fixtures.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'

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
    fakePlatform.domain.clear.resolves([])

    const {stderr} = await runCommand(DomainsClear, ['--app', 'myapp'])

    expect(stderr).to.contain('Removing all domains from ⬢ myapp... done')
    expect(fakePlatform.domain.clear.calledOnceWithExactly('myapp')).to.equal(true)
  })

  describe('--json', function () {
    it('returns the deleted domains', async function () {
      fakePlatform.domain.clear.resolves([{...apexDomain, dns_record_type: 'ALIAS/ANAME'}, {...wwwDomain, dns_record_type: 'CNAME'}])

      await expectJsonSnapshot(this, DomainsClear, ['--app', 'myapp'])
    })

    it('returns an empty array when the app had no custom domains', async function () {
      fakePlatform.domain.clear.resolves([])

      const {exitCode, json} = await runCommandJson(DomainsClear, ['--app', 'myapp'])

      expect(exitCode).to.equal(undefined)
      expect(json).to.deep.equal([])
    })

    it('fails naming the domains already deleted when a later delete fails', async function () {
      const cause = Object.assign(new Error('Internal server error.'), {statusCode: 500})
      fakePlatform.domain.clear.rejects(new DomainsClearError('myapp', [{...apexDomain, dns_record_type: 'ALIAS/ANAME'}], cause))

      const {exitCode, json} = await runCommandJson<{error: {id: string; message: string; statusCode: number}}>(DomainsClear, ['--app', 'myapp'])

      expect(exitCode).to.equal(1)
      expect(json.error).to.include({
        id: 'clear_failed',
        message: 'Deleted 1 custom domain from myapp (example.com), then a delete failed: Internal server error.',
        statusCode: 500,
      })
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.domain.clear.rejects(new Error("Couldn't find that app."))

      await expectJsonError(DomainsClear, ['--app', 'myapp'], "Couldn't find that app.")
    })
  })
})
