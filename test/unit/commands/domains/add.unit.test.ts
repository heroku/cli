import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {CreateAndWaitOptions} from '@heroku/sdk/extensions/platform'
import {Domain} from '@heroku/types/3.sdk'
import {expect} from 'chai'
import {restore, SinonStub, stub} from 'sinon'

import DomainsAdd from '../../../../src/commands/domains/add.js'
import {apexDomain, wwwDomain} from '../../../fixtures/domains/fixtures.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  app: {info: SinonStub}
  domain: {add: SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    app: {info: stub()},
    domain: {add: stub()},
  }
}

describe('domains:add', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    restore()
  })

  const domainsResponse = {
    acm_status: null,
    acm_status_reason: null,
    app: {
      id: '01234567-89ab-cdef-0123-456789abcdef',
      name: 'myapp',
    },
    cname: null,
    created_at: '2012-01-01T12:00:00Z',
    hostname: 'example.com',
    id: '01234567-89ab-cdef-0123-456789abcdef',
    kind: 'custom',
    status: 'pending',
    updated_at: '2012-01-01T12:00:00Z',
  }

  describe('adding a domain to an app with multiple certs', function () {
    const domainsResponseWithEndpoint = {
      ...domainsResponse,
      sni_endpoint: {
        name: 'my-cert',
      },
    }

    describe('using the --cert flag', function () {
      it('adds the domain to the app', async function () {
        fakePlatform.domain.add.resolves(domainsResponseWithEndpoint)

        const {stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp', '--cert', 'my-cert'])
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')

        const [app, hostname, options] = fakePlatform.domain.add.firstCall.args
        expect(app).to.equal('myapp')
        expect(hostname).to.equal('example.com')
        expect(options.resolveSniEndpoint).to.be.a('function')
        expect(options.sniEndpoint).to.equal('my-cert')
        expect(options.wait).to.be.undefined
      })

      it('adds the domain to the app with the --wait flag', async function () {
        fakePlatform.domain.add.callsFake(async (_app: string, hostname: string, opts?: CreateAndWaitOptions) => {
          opts?.poller?.onStart?.({hostname} as Domain)
          opts?.poller?.onStop?.({hostname} as Domain)
          return domainsResponseWithEndpoint
        })

        const {stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp', '--cert', 'my-cert', '--wait'])
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')
        expect(stderr).to.contain('Waiting for example.com... done')

        const [app, hostname, options] = fakePlatform.domain.add.firstCall.args
        expect(app).to.equal('myapp')
        expect(hostname).to.equal('example.com')
        expect(options.resolveSniEndpoint).to.be.a('function')
        expect(options.sniEndpoint).to.equal('my-cert')
        expect(options.wait).to.equal(true)
      })
    })

    describe('without passing a cert', function () {
      const certsResponse = [
        {
          app: {
            name: 'myapp',
          },
          displayName: 'Best Cert Ever',
          name: 'cert1',
          ssl_cert: {
            cert_domains: ['foo.com', 'bar.com', 'baz.com', 'baq.com', 'blah.com', 'rejairieja.com'],
          },
        },
        {
          app: {
            name: 'myapp',
          },
          name: 'cert2',
          ssl_cert: {
            cert_domains: ['foo.com', 'bar.com', 'baz.com', 'baq.com', 'blah.com', 'rejairieja.com'],
          },
        },
      ]

      let promptForCertStub: SinonStub

      beforeEach(function () {
        promptForCertStub = stub(DomainsAdd.prototype, 'promptForCert').resolves('my-cert')
      })

      afterEach(function () {
        promptForCertStub.restore()
      })

      it('adds the domain to the app', async function () {
        fakePlatform.app.info.resolves({acm: false})
        fakePlatform.domain.add.callsFake(async (_app, _hostname, options) => {
          await options.resolveSniEndpoint(certsResponse)
          return domainsResponseWithEndpoint
        })

        const {stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp'])
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... resolving SNI endpoint')
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')

        const [app, hostname, options] = fakePlatform.domain.add.firstCall.args
        expect(app).to.equal('myapp')
        expect(hostname).to.equal('example.com')
        expect(options.resolveSniEndpoint).to.be.a('function')
        expect(options.sniEndpoint).to.be.undefined
        expect(options.wait).to.be.undefined
        expect(promptForCertStub.calledOnce).to.equal(true)
      })
    })
  })

  describe('adding a domain to an app with ACM enabled', function () {
    const certsResponse = [
      {name: 'cert1', ssl_cert: {cert_domains: ['foo.com']}},
      {name: 'cert2', ssl_cert: {cert_domains: ['bar.com']}},
    ]

    it('skips the SNI chooser and leaves sni_endpoint unset', async function () {
      const promptForCertStub = stub(DomainsAdd.prototype, 'promptForCert')
      fakePlatform.app.info.resolves({acm: true})
      let resolvedSelection: unknown = 'unset'
      fakePlatform.domain.add.callsFake(async (_app, _hostname, options) => {
        resolvedSelection = await options.resolveSniEndpoint(certsResponse)
        return domainsResponse
      })

      try {
        const {stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp'])
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')
        expect(promptForCertStub.called).to.equal(false)
        expect(resolvedSelection).to.be.undefined
      } finally {
        promptForCertStub.restore()
      }
    })
  })

  it('rejects -j', async function () {
    const {error} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp', '-j'])

    expect(error?.message).to.contain('Nonexistent flag: -j')
    expect(fakePlatform.domain.add.called).to.equal(false)
  })

  describe('--json', function () {
    it('returns the created domain', async function () {
      fakePlatform.domain.add.resolves(apexDomain)

      await expectJsonSnapshot(this, DomainsAdd, ['example.com', '--app', 'myapp'])
    })

    it('returns the final domain with --wait', async function () {
      fakePlatform.domain.add.resolves(wwwDomain)

      await expectJsonSnapshot(this, DomainsAdd, ['www.example.com', '--app', 'myapp', '--cert', 'tokyo-1234', '--wait'])

      expect(fakePlatform.domain.add.firstCall.args[2]).to.include({sniEndpoint: 'tokyo-1234', wait: true})
    })

    it('fails asking for --cert instead of prompting for an SNI endpoint', async function () {
      const promptForCertStub = stub(DomainsAdd.prototype, 'promptForCert')
      fakePlatform.app.info.resolves({acm: false})
      fakePlatform.domain.add.callsFake(async (_app, _hostname, options) => {
        await options.resolveSniEndpoint([{name: 'cert1', ssl_cert: {}}, {name: 'cert2', ssl_cert: {}}])
        return apexDomain
      })

      const message = "myapp has more than one SNI endpoint. Pass --cert with the one to use for example.com (cert1, cert2), or --no-cert for none; commands don't prompt with --json."
      await expectJsonError(DomainsAdd, ['example.com', '--app', 'myapp'], message)

      expect(promptForCertStub.called).to.equal(false)
    })

    it('adds the domain without an SNI endpoint, without prompting, when ACM is enabled', async function () {
      const promptForCertStub = stub(DomainsAdd.prototype, 'promptForCert')
      let selection: unknown = 'not called'
      fakePlatform.app.info.resolves({acm: true})
      fakePlatform.domain.add.callsFake(async (_app, _hostname, options) => {
        selection = await options.resolveSniEndpoint([{name: 'cert1', ssl_cert: {}}, {name: 'cert2', ssl_cert: {}}])
        return apexDomain
      })

      const {exitCode, json} = await runCommandJson<{hostname: string}>(DomainsAdd, ['example.com', '--app', 'myapp'])

      expect(exitCode).to.equal(undefined)
      expect(json.hostname).to.equal('example.com')
      expect(selection).to.equal(undefined)
      expect(promptForCertStub.called).to.equal(false)
    })

    it('adds the domain without an SNI endpoint, without prompting or checking ACM, with --no-cert', async function () {
      const promptForCertStub = stub(DomainsAdd.prototype, 'promptForCert')
      let selection: unknown = 'not called'
      fakePlatform.domain.add.callsFake(async (_app, _hostname, options) => {
        selection = await options.resolveSniEndpoint([{name: 'cert1', ssl_cert: {}}, {name: 'cert2', ssl_cert: {}}])
        return apexDomain
      })

      const {exitCode, json} = await runCommandJson<{hostname: string}>(DomainsAdd, ['example.com', '--app', 'myapp', '--no-cert'])

      expect(exitCode).to.equal(undefined)
      expect(json.hostname).to.equal('example.com')
      expect(selection).to.equal(null)
      expect(fakePlatform.domain.add.firstCall.args[2].sniEndpoint).to.equal(undefined)
      expect(fakePlatform.app.info.called).to.equal(false)
      expect(promptForCertStub.called).to.equal(false)
    })

    it('rejects --cert with --no-cert', async function () {
      const {exitCode, json} = await runCommandJson<{error: {message: string}}>(DomainsAdd, ['example.com', '--app', 'myapp', '--cert', 'cert1', '--no-cert'])

      expect(exitCode).to.equal(2)
      expect(json.error.message).to.contain('cannot also be provided when using')
      expect(fakePlatform.domain.add.called).to.equal(false)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.domain.add.rejects(new Error('example.com is currently in use by another app.'))

      await expectJsonError(DomainsAdd, ['example.com', '--app', 'myapp'], 'example.com is currently in use by another app.')
    })
  })
})
