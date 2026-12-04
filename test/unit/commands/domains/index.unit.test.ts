import {runCommand} from '@heroku-cli/test-utils'
import {hux} from '@heroku/heroku-cli-util'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import {restore, SinonStub, stub} from 'sinon'

import DomainsIndex from '../../../../src/commands/domains/index.js'
import {
  apexDomain, domainList, herokuDomain, publicSuffixApexDomain, wwwDomain,
} from '../../../fixtures/domains/fixtures.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'
import removeAllWhitespace from '../../../helpers/utils/remove-whitespaces.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

type FakePlatform = {
  domain: {list: SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    domain: {list: stub()},
  }
}

describe('domains', function () {
  let confirmStub: SinonStub
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    confirmStub = stub(DomainsIndex.prototype, 'confirmDisplayAllDomains')
      .resolves(true)
  })

  afterEach(function () {
    restore()
  })

  const herokuOnlyDomainsResponse = [
    {
      acm_status: null,
      acm_status_reason: null,
      app: {
        id: '01234567-89ab-cdef-0123-456789abcdef',
        name: 'myapp',
      },
      cname: null,
      created_at: '2012-01-01T12:00:00Z',
      hostname: 'myapp.herokuapp.com',
      id: '01234567-89ab-cdef-0123-456789abcdef',
      kind: 'heroku',
      status: 'pending',
      updated_at: '2012-01-01T12:00:00Z',
    },
  ]

  const herokuAndCustomDomainsResponse = [
    ...herokuOnlyDomainsResponse,
    {
      acm_status: 'failing',
      acm_status_reason: 'Failing CCA check',
      app: {
        id: '01234567-89ab-cdef-0123-456789abcdef',
        name: 'myapp',
      },
      cname: 'foo.herokudns.com',
      created_at: '2012-01-01T12:00:00Z',
      hostname: 'example.com',
      id: '11434567-89ab-cdef-0123-456789abcdef',
      kind: 'custom',
      status: 'succeeded',
      updated_at: '2012-01-01T12:00:00Z',
    },
    {
      acm_status: 'failing',
      acm_status_reason: 'Failing CCA check',
      app: {
        id: '01234567-89ab-cdef-0123-456789abcdef',
        name: 'myapp',
      },
      cname: 'bar.herokudns.com',
      created_at: '2012-01-01T12:00:00Z',
      hostname: 'www.example.com',
      id: '11234567-89ab-cdef-0123-456789abcdef',
      kind: 'custom',
      status: 'succeeded',
      updated_at: '2012-01-01T12:00:00Z',
    },
    {
      acm_status: 'failing',
      acm_status_reason: 'Failing CCA check',
      app: {
        id: '01234567-89ab-cdef-0123-456789abcdef',
        name: 'myapp',
      },
      cname: 'buzz.herokudns.com',
      created_at: '2012-01-01T12:00:00Z',
      hostname: '*.example.com',
      id: '12234567-89ab-cdef-0123-456789abcdef',
      kind: 'custom',
      status: 'succeeded',
      updated_at: '2012-01-01T12:00:00Z',
    },
  ]

  const herokuDomainWithSniEndpoint = [
    {
      acm_status: 'failing',
      acm_status_reason: 'Failing CCA check',
      app: {
        id: '01234567-89ab-cdef-0123-456789abcdef',
        name: 'myapp',
      },
      cname: 'buzz.herokudns.com',
      created_at: '2012-01-01T12:00:00Z',
      hostname: '*.example.com',
      id: '12234567-89ab-cdef-0123-456789abcdef',
      kind: 'custom',
      sni_endpoint: {
        id: 1,
        name: 'some haiku',
      },
      status: 'succeeded',
      updated_at: '2012-01-01T12:00:00Z',
    },
  ]

  it('does not show the custom domain header if there are no custom domains', async function () {
    fakePlatform.domain.list.resolves(herokuOnlyDomainsResponse)

    const {stdout} = await runCommand(DomainsIndex, ['--app', 'myapp'])
    expect(stdout).to.contain('=== ⬢ myapp Heroku Domain\n\nmyapp.herokuapp.com')
    expect(stdout).to.contain('myapp.herokuapp.com')
    expect(stdout).to.not.contain('=== ⬢ myapp Custom Domains')
    expect(fakePlatform.domain.list.calledOnceWithExactly('myapp')).to.equal(true)
  })

  it('shows a list of domains and their DNS targets when there are custom domains', async function () {
    fakePlatform.domain.list.resolves(herokuAndCustomDomainsResponse)

    const {stdout} = await runCommand(DomainsIndex, ['--app', 'myapp'])
    const actual = removeAllWhitespace(stdout)
    expect(stdout).to.contain('=== ⬢ myapp Heroku Domain\n\nmyapp.herokuapp.com')
    expect(stdout).to.contain('myapp.herokuapp.com')
    expect(stdout).to.contain('=== ⬢ myapp Custom Domains')
    expect(actual).to.contain(removeAllWhitespace('Domain Name     DNS Record Type DNS Target'))
    expect(actual).to.contain(removeAllWhitespace('example.com     ALIAS/ANAME     foo.herokudns.com'))
    expect(actual).to.contain(removeAllWhitespace('www.example.com CNAME           bar.herokudns.com'))
    expect(actual).to.contain(removeAllWhitespace('*.example.com   CNAME           buzz.herokudns.com'))
  })

  it('shows the SNI endpoint column when multiple sni endpoints are enabled', async function () {
    fakePlatform.domain.list.resolves(herokuDomainWithSniEndpoint)

    const {stdout} = await runCommand(DomainsIndex, ['--app', 'myapp'])
    const actual = removeAllWhitespace(stdout)
    expect(actual).to.contain(removeAllWhitespace('Domain Name   DNS Record Type DNS Target         SNI Endpoint'))
    expect(actual).to.contain(removeAllWhitespace('*.example.com CNAME           buzz.herokudns.com some haiku'))
  })

  it('shows warning message for over 100 domains', async function () {
    const domainData = {
      acm_status: null,
      acm_status_reason: null,
      app: {
        id: '01234567-89ab-cdef-0123-456789abcdef',
        name: 'myapp',
      },
      cname: null,
      created_at: '2012-01-01T12:00:00Z',
      hostname: 'example.com',
      id: '11434567-89ab-cdef-0123-456789abcdef',
      kind: 'custom',
      status: 'succeeded',
      updated_at: '2012-01-01T12:00:00Z',
    }

    fakePlatform.domain.list.resolves(new Array(1000).fill(domainData)) // eslint-disable-line unicorn/no-new-array

    const {stderr, stdout} = await runCommand(DomainsIndex, ['--app', 'myapp'])
    expect(stdout).to.contain('=== ⬢ myapp Heroku Domain')
    expect(unwrap(stderr)).to.contain('Warning: This app has over 100 domains. Your terminal may not be configured to display the total amount of domains.')
  })

  it('passes no-wrap option through to table rendering', async function () {
    fakePlatform.domain.list.resolves(herokuAndCustomDomainsResponse)
    const tableStub = stub(hux, 'table').returns('')

    await runCommand(DomainsIndex, ['--app', 'myapp', '--no-wrap'])

    expect(tableStub.calledOnce).to.equal(true)
    const callArgs = tableStub.firstCall.args
    expect(callArgs[2]).to.include({maxWidth: 'none', overflow: 'truncate'})

    tableStub.restore()
  })

  it('classifies root domains with the Public Suffix List', async function () {
    fakePlatform.domain.list.resolves(domainList)

    const {stdout} = await runCommand(DomainsIndex, ['--app', 'myapp'])

    expect(removeAllWhitespace(stdout)).to.contain(removeAllWhitespace('example.co.nl ALIAS/ANAME nl-target.herokudns.com'))
  })

  it('filters only the custom domains', async function () {
    fakePlatform.domain.list.resolves(domainList)

    const {stdout} = await runCommand(DomainsIndex, ['--app', 'myapp', '--filter', 'DNS Record Type=ALIAS'])
    const customSection = stdout.slice(stdout.indexOf('Custom Domains'))

    expect(customSection).to.contain('example.com')
    expect(customSection).to.contain('example.co.nl')
    expect(customSection).to.not.contain('www.example.com')
    expect(customSection).to.not.contain(herokuDomain.hostname)
  })

  it('rejects -j', async function () {
    const {error} = await runCommand(DomainsIndex, ['--app', 'myapp', '-j'])

    expect(error?.message).to.contain('Nonexistent flag: -j')
    expect(fakePlatform.domain.list.called).to.equal(false)
  })

  describe('--json', function () {
    it('returns every domain in API order, each with its DNS record type', async function () {
      fakePlatform.domain.list.resolves(domainList)

      const {json} = await expectJsonSnapshot<{dns_record_type: null | string; hostname: string}[]>(this, DomainsIndex, ['--app', 'myapp'])

      expect(json.map(({dns_record_type, hostname}) => [hostname, dns_record_type])).to.deep.equal([
        [herokuDomain.hostname, null],
        [wwwDomain.hostname, 'CNAME'],
        [apexDomain.hostname, 'ALIAS/ANAME'],
        [publicSuffixApexDomain.hostname, 'ALIAS/ANAME'],
      ])
    })

    it('ignores the table-shaping flags', async function () {
      fakePlatform.domain.list.resolves(domainList)

      const plain = await runCommandJson(DomainsIndex, ['--app', 'myapp'])
      const shaped = await runCommandJson(DomainsIndex, [
        '--app', 'myapp', '--filter', 'Domain Name=www', '--sort', 'Domain Name', '--columns', 'Domain Name', '--csv', '--extended', '--no-wrap',
      ])

      expect(shaped.exitCode).to.equal(undefined)
      expect(shaped.json).to.deep.equal(plain.json)
    })

    it('returns over 100 domains without prompting', async function () {
      // eslint-disable-next-line unicorn/no-new-array
      fakePlatform.domain.list.resolves(new Array(101).fill(apexDomain))

      const {exitCode, json, stderr} = await runCommandJson<unknown[]>(DomainsIndex, ['--app', 'myapp'])

      expect(exitCode).to.equal(undefined)
      expect(json).to.have.length(101)
      expect(confirmStub.called).to.equal(false)
      expect(stderr).to.not.contain('over 100 domains')
    })

    it('returns an empty list when there are no domains', async function () {
      fakePlatform.domain.list.resolves([])

      await expectJsonSnapshot(this, DomainsIndex, ['--app', 'myapp'])
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.domain.list.rejects(new Error("Couldn't find that app."))

      await expectJsonError(DomainsIndex, ['--app', 'myapp'], "Couldn't find that app.")
    })
  })
})
