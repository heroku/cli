import type {OauthClient} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import ClientsDestroy from '../../../../src/commands/clients/destroy.js'
import {awesomeClient} from '../../../fixtures/clients/fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'

type FakePlatform = {
  oauthClient: {delete: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthClient: {delete: sinon.stub()},
  }
}

describe('clients:destroy', function () {
  let fakePlatform: FakePlatform

  const {id} = awesomeClient

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    fakePlatform.oauthClient.delete.resolves(awesomeClient)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('destroys the client', async function () {
    const {stderr, stdout} = await runCommand(ClientsDestroy, [id])

    expect(stdout).to.equal('')
    expect(stderr).to.contain(`Destroying ${id}... done\n`)
    expect(fakePlatform.oauthClient.delete.calledOnceWithExactly(id)).to.equal(true)
  })

  describe('--json', function () {
    it('returns the deleted SDK client', async function () {
      const {json} = await expectJsonSnapshot<OauthClient>(this, ClientsDestroy, [id])

      expect(json).to.deep.equal(awesomeClient)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.oauthClient.delete.rejects(new Error('Couldn\'t find that OAuth client.'))

      await expectJsonError(ClientsDestroy, [id], 'Couldn\'t find that OAuth client.')
    })
  })
})
