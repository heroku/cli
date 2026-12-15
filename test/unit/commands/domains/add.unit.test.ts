import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import {SinonStub, stub} from 'sinon'

import DomainsAdd from '../../../../src/commands/domains/add.js'

describe('domains:add', function () {
  afterEach(function () {
    nock.cleanAll()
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
        nock('https://api.heroku.com')
          .post('/apps/myapp/domains', {
            hostname: 'example.com',
            sni_endpoint: 'my-cert',
          })
          .reply(200, domainsResponseWithEndpoint)

        const {stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp', '--cert', 'my-cert'])
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')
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
        nock('https://api.heroku.com')
          .get('/apps/myapp')
          .reply(200, {acm: false})
          .get('/apps/myapp/sni-endpoints')
          .reply(200, certsResponse)
          .post('/apps/myapp/domains', {
            hostname: 'example.com',
            sni_endpoint: 'my-cert',
          })
          .reply(200, domainsResponseWithEndpoint)

        const {stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp'])
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')
        expect(promptForCertStub.calledOnce).to.equal(true)
      })
    })
  })

  describe('adding a domain to an app with ACM enabled', function () {
    it('skips the SNI chooser and leaves sni_endpoint null', async function () {
      const promptForCertStub = stub(DomainsAdd.prototype, 'promptForCert')

      nock('https://api.heroku.com')
        .get('/apps/myapp')
        .reply(200, {acm: true})
        .post('/apps/myapp/domains', {
          hostname: 'example.com',
          sni_endpoint: null,
        })
        .reply(200, domainsResponse)

      try {
        const {stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp'])
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')
        expect(promptForCertStub.called).to.equal(false)
      } finally {
        promptForCertStub.restore()
      }
    })
  })

  describe('adding a domain with a token that cannot list certs', function () {
    it('skips the cert list and goes on to the POST', async function () {
      const promptForCertStub = stub(DomainsAdd.prototype, 'promptForCert')

      nock('https://api.heroku.com')
        .get('/apps/myapp')
        .reply(200, {acm: false})
        .get('/apps/myapp/sni-endpoints')
        .reply(403, {id: 'insufficient_scope', message: "This token's scope doesn't allow this.", scope: 'app:x.code.read'})
        .post('/apps/myapp/domains', {hostname: 'example.com', sni_endpoint: null})
        .reply(200, domainsResponse)

      try {
        const {error, stderr} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp'])
        expect(error).to.be.undefined
        expect(stderr).to.contain('Adding example.com to ⬢ myapp... done')
        expect(promptForCertStub.called).to.equal(false)
      } finally {
        promptForCertStub.restore()
      }
    })

    it('does not swallow a plain 403 from the cert list', async function () {
      nock('https://api.heroku.com')
        .get('/apps/myapp')
        .reply(200, {acm: false})
        .get('/apps/myapp/sni-endpoints')
        .reply(403, {id: 'forbidden', message: 'Forbidden'})

      const {error} = await runCommand(DomainsAdd, ['example.com', '--app', 'myapp'])
      expect(error?.message).to.include('Forbidden')
    })
  })
})
