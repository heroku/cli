import type {OauthClient} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import ClientsUpdate from '../../../../src/commands/clients/update.js'
import {awesomeClient} from '../../../fixtures/clients/fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  oauthClient: {update: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthClient: {update: sinon.stub()},
  }
}

describe('clients:update', function () {
  let fakePlatform: FakePlatform

  const {id} = awesomeClient
  const renamed = {...awesomeClient, name: 'newname', updated_at: '2026-03-04T05:06:07Z'} satisfies OauthClient

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  context('with a name flag', function () {
    it('updates the client name', async function () {
      fakePlatform.oauthClient.update.resolves(renamed)

      const {stderr, stdout} = await runCommand(ClientsUpdate, [id, '--name', 'newname'])

      expect(stdout).to.equal('')
      expect(stderr).to.contain(`Updating ${id}... done\n`)
      expect(fakePlatform.oauthClient.update.calledOnceWithExactly(id, {name: 'newname'})).to.equal(true)
    })
  })

  context('with a url flag', function () {
    it('updates the client url', async function () {
      fakePlatform.oauthClient.update.resolves({...awesomeClient, redirect_uri: 'https://heroku.com'})

      const {stderr} = await runCommand(ClientsUpdate, [id, '--url', 'https://heroku.com'])

      expect(stderr).to.contain(`Updating ${id}... done\n`)
      expect(fakePlatform.oauthClient.update.calledOnceWithExactly(id, {redirect_uri: 'https://heroku.com'})).to.equal(true)
    })
  })

  context('with no flags', function () {
    it('errors with no changes provided', async function () {
      const {error} = await runCommand(ClientsUpdate, [id])

      expect(error?.message).to.equal('No changes provided.')
      expect(error?.oclif?.exit).to.equal(2)
      expect(fakePlatform.oauthClient.update.called).to.equal(false)
    })
  })

  context('with an insecure url', function () {
    it('rejects the url before calling the API', async function () {
      const {error} = await runCommand(ClientsUpdate, [id, '--url', 'http://myapp.com'])

      expect(error?.message).to.contain('Unsupported callback URL')
      expect(fakePlatform.oauthClient.update.called).to.equal(false)
    })
  })

  describe('--json', function () {
    it('returns the updated SDK client', async function () {
      fakePlatform.oauthClient.update.resolves(renamed)

      const {json} = await expectJsonSnapshot<OauthClient>(this, ClientsUpdate, [id, '--name', 'newname'])

      expect(json).to.deep.equal(renamed)
    })

    it('returns an error document when no changes are provided', async function () {
      await expectJsonError(ClientsUpdate, [id], 'No changes provided.', {exitCode: 2})

      expect(fakePlatform.oauthClient.update.called).to.equal(false)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.oauthClient.update.rejects(new Error('Couldn\'t find that OAuth client.'))

      await expectJsonError(ClientsUpdate, [id, '--name', 'newname'], 'Couldn\'t find that OAuth client.')
    })
  })
})
