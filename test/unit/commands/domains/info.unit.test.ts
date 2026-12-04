import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import {restore, SinonStub, stub} from 'sinon'

import DomainsInfo from '../../../../src/commands/domains/info.js'
import {wwwDomain} from '../../../fixtures/domains/fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  domain: {info: SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    domain: {info: stub()},
  }
}

describe('domains:info', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    restore()
  })

  const domainInfoResponse = {
    acm_status: 'pending',
    acm_status_reason: 'Failing CCA check',
    app: {
      id: '01234567-89ab-cdef-0123-456789abcdef',
      name: 'myapp',
    },
    cname: 'example.herokudns.com',
    created_at: '2012-01-01T12:00:00Z',
    hostname: 'www.example.com',
    id: '01234567-89ab-cdef-0123-456789abcdef',
    kind: 'custom',
    status: 'pending',
    updated_at: '2012-01-01T12:00:00Z',
  }

  it('shows detailed information about a domain', async function () {
    fakePlatform.domain.info.resolves(domainInfoResponse)

    const {stdout} = await runCommand(DomainsInfo, ['www.example.com', '--app', 'myapp'])
    expect(fakePlatform.domain.info.calledOnceWithExactly('myapp', 'www.example.com')).to.equal(true)

    expect(stdout).to.contain('acm_status:        pending')
    expect(stdout).to.contain('acm_status_reason: Failing CCA check')
    expect(stdout).to.contain('app:               myapp')
    expect(stdout).to.contain('cname:             example.herokudns.com')
    expect(stdout).to.contain('created_at:        2012-01-01T12:00:00Z')
    expect(stdout).to.contain('hostname:          www.example.com')
    expect(stdout).to.contain('kind:              custom')
    expect(stdout).to.contain('status:            pending')
    expect(stdout).to.contain('updated_at:        2012-01-01T12:00:00Z')
  })

  describe('--json', function () {
    it('returns the domain as the API does, with its app object', async function () {
      fakePlatform.domain.info.resolves(wwwDomain)

      const {json} = await expectJsonSnapshot<{app: unknown}>(this, DomainsInfo, ['www.example.com', '--app', 'myapp'])

      expect(json.app).to.deep.equal(wwwDomain.app)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.domain.info.rejects(new Error("Couldn't find that domain."))

      await expectJsonError(DomainsInfo, ['www.example.com', '--app', 'myapp'], "Couldn't find that domain.")
    })
  })
})
