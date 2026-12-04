import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import {restore, SinonStub, stub} from 'sinon'

import DomainsUpdate from '../../../../src/commands/domains/update.js'
import {wwwDomain} from '../../../fixtures/domains/fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  domain: {update: SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    domain: {update: stub()},
  }
}

describe('domains:update', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    restore()
  })

  const responseBody = {
    acm_status: null,
    acm_status_reason: null,
    app: {id: '9b688aae-2873-419a-9ec6-f4076d945436', name: 'multi-sni-testing'},
    cname: 'powerful-quail-4c0079v4aa19q90x6kz2m7qk.herokudns.com',
    created_at: '2019-12-10T17:53:01Z',
    hostname: 'example.com',
    id: '7ac15e30-6460-48e1-919a-e794bf3512ac',
    kind: 'custom',
    sni_endpoint: {
      id: '8cae023a-d8f1-4aca-9929-e516dc011694',
    },
    status: 'succeeded',
  }

  it('updates the domain to use a different certificate', async function () {
    fakePlatform.domain.update.resolves(responseBody)

    const {stderr} = await runCommand(DomainsUpdate, ['example.com', '--cert', 'sniendpoint-id', '--app', 'myapp'])

    expect(stderr).to.contain('Updating example.com to use sniendpoint-id certificate... done')
    expect(fakePlatform.domain.update.calledOnceWithExactly('myapp', 'example.com', {sni_endpoint: 'sniendpoint-id'})).to.equal(true)
  })

  it('fails when the API rejects the update', async function () {
    fakePlatform.domain.update.rejects(new Error("Couldn't find that SNI endpoint."))

    const {error, stderr} = await runCommand(DomainsUpdate, ['example.com', '--cert', 'nope', '--app', 'myapp'])

    expect(error?.message).to.equal("Couldn't find that SNI endpoint.")
    // The API error itself, not a ux.error wrapper: oclif exits 1 for it, where ux.error exited 2.
    expect(error).to.not.have.nested.property('oclif.exit')
    expect(stderr).to.contain('Updating example.com to use nope certificate...')
    expect(stderr).to.not.contain('done')
  })

  describe('--json', function () {
    it('returns the updated domain', async function () {
      fakePlatform.domain.update.resolves(wwwDomain)

      await expectJsonSnapshot(this, DomainsUpdate, ['www.example.com', '--cert', 'tokyo-1234', '--app', 'myapp'])
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.domain.update.rejects(new Error("Couldn't find that SNI endpoint."))

      await expectJsonError(DomainsUpdate, ['www.example.com', '--cert', 'nope', '--app', 'myapp'], "Couldn't find that SNI endpoint.")
    })
  })
})
