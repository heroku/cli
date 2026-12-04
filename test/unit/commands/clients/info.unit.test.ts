import type {OauthClient} from '@heroku/types/3.sdk'

import {captureOutput, runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import ClientsInfo from '../../../../src/commands/clients/info.js'
import {awesomeClient} from '../../../fixtures/clients/fixtures.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'
import {getConfig} from '../../../helpers/test-instances.js'

type FakePlatform = {
  oauthClient: {info: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthClient: {info: sinon.stub()},
  }
}

describe('clients:info', function () {
  let fakePlatform: FakePlatform

  const {id} = awesomeClient

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    fakePlatform.oauthClient.info.resolves(awesomeClient)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('gets the client info', async function () {
    const {stdout} = await runCommand(ClientsInfo, [id])

    expect(stdout).to.contain('=== awesome\n')
    expect(stdout).to.contain('id:           f6e8d969-129f-42d2-854b-c2eca9d5a42e\n')
    expect(stdout).to.contain('name:         awesome\n')
    expect(stdout).to.contain('redirect_uri: https://myapp.com\n')
    expect(stdout).to.contain('secret:       fake-client-secret-0000\n')
    expect(fakePlatform.oauthClient.info.calledOnceWithExactly(id)).to.equal(true)
  })

  context('with shell flag', function () {
    it('gets the client info as shell', async function () {
      const {stdout} = await runCommand(ClientsInfo, [id, '--shell'])

      expect(stdout).to.equal('HEROKU_OAUTH_ID=f6e8d969-129f-42d2-854b-c2eca9d5a42e\nHEROKU_OAUTH_SECRET=fake-client-secret-0000\n')
    })
  })

  describe('--json', function () {
    it('returns the SDK client', async function () {
      const {json} = await expectJsonSnapshot<OauthClient>(this, ClientsInfo, [id])

      expect(json).to.deep.equal(awesomeClient)
    })

    it('no longer accepts -j', async function () {
      const {error} = await runCommand(ClientsInfo, [id, '-j'])

      expect(error?.message).to.contain('Nonexistent flag: -j')
      expect(fakePlatform.oauthClient.info.called).to.equal(false)
    })

    it('rejects --shell with --json', async function () {
      const {exitCode, json} = await runCommandJson<{error: {message: string}}>(ClientsInfo, [id, '--shell'])

      expect(exitCode).to.equal(2)
      expect(json.error.message).to.contain('--json=true cannot also be provided when using --shell')
      expect(fakePlatform.oauthClient.info.called).to.equal(false)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.oauthClient.info.rejects(new Error('Couldn\'t find that OAuth client.'))

      await expectJsonError(ClientsInfo, [id], 'Couldn\'t find that OAuth client.')
    })
  })

  context('with shell flag and HEROKU_CONTENT_TYPE=json', function () {
    let previous: string | undefined

    beforeEach(function () {
      previous = process.env.HEROKU_CONTENT_TYPE
      process.env.HEROKU_CONTENT_TYPE = 'json'
    })

    afterEach(function () {
      if (previous === undefined) delete process.env.HEROKU_CONTENT_TYPE
      else process.env.HEROKU_CONTENT_TYPE = previous
    })

    it('prints shell format, not JSON', async function () {
      const cmd = new ClientsInfo([id, '--shell'], await getConfig()) as unknown as {_run(): Promise<unknown>}

      const {stdout} = await captureOutput(async () => {
        await cmd._run()
      })

      expect(ansis.strip(stdout)).to.equal('HEROKU_OAUTH_ID=f6e8d969-129f-42d2-854b-c2eca9d5a42e\nHEROKU_OAUTH_SECRET=fake-client-secret-0000\n')
    })
  })
})
