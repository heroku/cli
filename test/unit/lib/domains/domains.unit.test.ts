import {expect} from 'chai'

import {dnsRecordTypeOrNull, withDnsRecordType} from '../../../../src/lib/domains/domains.js'

const custom = (hostname: string) => dnsRecordTypeOrNull({hostname, kind: 'custom'})

describe('lib/domains', function () {
  describe('dnsRecordTypeOrNull', function () {
    it('is CNAME for a subdomain, including wildcards', function () {
      expect(custom('www.example.com')).to.equal('CNAME')
      expect(custom('www.example.co.uk')).to.equal('CNAME')
      expect(custom('*.example.com')).to.equal('CNAME')
    })

    it('is ALIAS/ANAME for a root domain, using the Public Suffix List', function () {
      expect(custom('example.com')).to.equal('ALIAS/ANAME')
      expect(custom('example.co.uk')).to.equal('ALIAS/ANAME')
      expect(custom('example.co.nl')).to.equal('ALIAS/ANAME')
      expect(custom('example.eu.org')).to.equal('ALIAS/ANAME')
    })

    it('is null for a hostname it cannot classify', function () {
      expect(custom('localhost')).to.equal(null)
      expect(custom('')).to.equal(null)
    })

    it('is null for a Heroku domain', function () {
      expect(dnsRecordTypeOrNull({hostname: 'myapp.herokuapp.com', kind: 'heroku'})).to.equal(null)
    })
  })

  describe('withDnsRecordType', function () {
    it('adds dns_record_type without changing the other fields', function () {
      const domain = {cname: 'target.herokudns.com', hostname: 'www.example.com', kind: 'custom' as const}

      expect(withDnsRecordType(domain)).to.deep.equal({...domain, dns_record_type: 'CNAME'})
    })
  })
})
