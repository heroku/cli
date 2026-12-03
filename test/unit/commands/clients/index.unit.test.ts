import type {OauthClient} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import ClientsIndex from '../../../../src/commands/clients/index.js'
import {awesomeClient, clientList} from '../../../fixtures/clients/fixtures.js'
import {expectJsonSnapshot} from '../../../helpers/json-snapshot.js'
import removeAllWhitespace from '../../../helpers/utils/remove-whitespaces.js'

type FakePlatform = {
  oauthClient: {list: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthClient: {list: sinon.stub()},
  }
}

describe('clients', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  describe('with clients', function () {
    it('lists the clients', async function () {
      fakePlatform.oauthClient.list.resolves([awesomeClient])

      const {stdout} = await runCommand(ClientsIndex, [])

      const actual = removeAllWhitespace(stdout)
      const expected = removeAllWhitespace('awesome f6e8d969-129f-42d2-854b-c2eca9d5a42e https://myapp.com')
      expect(actual).to.include(expected)
    })

    it('lists the clients alphabetically by name', async function () {
      fakePlatform.oauthClient.list.resolves(clientList)

      const {stdout} = await runCommand(ClientsIndex, [])

      expect(stdout.indexOf('awesome')).to.be.lessThan(stdout.indexOf('zebra'))
    })
  })

  describe('without clients', function () {
    it('shows no clients message', async function () {
      fakePlatform.oauthClient.list.resolves([])

      const {stdout} = await runCommand(ClientsIndex, [])

      expect(stdout).to.equal('No OAuth clients.\n')
    })
  })

  describe('--json', function () {
    it('returns the SDK client list in API order', async function () {
      fakePlatform.oauthClient.list.resolves(clientList)

      const {json} = await expectJsonSnapshot<OauthClient[]>(this, ClientsIndex)

      expect(json.map(c => c.name)).to.deep.equal(['zebra', 'awesome'])
    })

    it('returns an empty list without the empty-state message', async function () {
      fakePlatform.oauthClient.list.resolves([])

      await expectJsonSnapshot<OauthClient[]>(this, ClientsIndex)
    })

    it('no longer accepts -j', async function () {
      fakePlatform.oauthClient.list.resolves(clientList)

      const {error} = await runCommand(ClientsIndex, ['-j'])

      expect(error?.message).to.contain('Nonexistent flag: -j')
      expect(fakePlatform.oauthClient.list.called).to.equal(false)
    })
  })
})
