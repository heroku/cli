import type {OauthClient} from '@heroku/types/3.sdk'

import {captureOutput, runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import ClientsRotate from '../../../../src/commands/clients/rotate.js'
import {awesomeClient} from '../../../fixtures/clients/fixtures.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'
import {getConfig} from '../../../helpers/test-instances.js'

type FakePlatform = {
  oauthClient: {rotateCredentials: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthClient: {rotateCredentials: sinon.stub()},
  }
}

describe('clients:rotate', function () {
  let fakePlatform: FakePlatform

  const {id} = awesomeClient
  const rotated = {...awesomeClient, secret: 'fake-rotated-secret-9999', updated_at: '2026-03-04T05:06:07Z'} satisfies OauthClient

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    fakePlatform.oauthClient.rotateCredentials.resolves(rotated)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('returns the client info', async function () {
    const {stderr, stdout} = await runCommand(ClientsRotate, [id])

    expect(stderr).to.contain('Rotating secret for f6e8d969-129f-42d2-854b-c2eca9d5a42e... done\n')
    expect(stdout).to.contain('=== awesome\n')
    expect(stdout).to.contain('id:           f6e8d969-129f-42d2-854b-c2eca9d5a42e\n')
    expect(stdout).to.contain('name:         awesome\n')
    expect(stdout).to.contain('redirect_uri: https://myapp.com\n')
    expect(stdout).to.contain('secret:       fake-rotated-secret-9999\n')
    expect(fakePlatform.oauthClient.rotateCredentials.calledOnceWithExactly(id)).to.equal(true)
  })

  context('with shell flag', function () {
    it('returns the client info as shell', async function () {
      const {stderr, stdout} = await runCommand(ClientsRotate, [id, '--shell'])

      expect(stderr).to.contain('Rotating secret for f6e8d969-129f-42d2-854b-c2eca9d5a42e... done\n')
      expect(stdout).to.equal('HEROKU_OAUTH_ID=f6e8d969-129f-42d2-854b-c2eca9d5a42e\nHEROKU_OAUTH_SECRET=fake-rotated-secret-9999\n')
    })
  })

  describe('--json', function () {
    it('returns the SDK client with the new secret', async function () {
      const {json} = await expectJsonSnapshot<OauthClient>(this, ClientsRotate, [id])

      expect(json.secret).to.equal('fake-rotated-secret-9999')
    })

    it('no longer accepts -j', async function () {
      const {error} = await runCommand(ClientsRotate, [id, '-j'])

      expect(error?.message).to.contain('Nonexistent flag: -j')
      expect(fakePlatform.oauthClient.rotateCredentials.called).to.equal(false)
    })

    it('rejects --shell with --json', async function () {
      const {exitCode, json} = await runCommandJson<{error: {message: string}}>(ClientsRotate, [id, '--shell'])

      expect(exitCode).to.equal(2)
      expect(json.error.message).to.contain('--json=true cannot also be provided when using --shell')
      expect(fakePlatform.oauthClient.rotateCredentials.called).to.equal(false)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.oauthClient.rotateCredentials.rejects(new Error('Couldn\'t find that OAuth client.'))

      await expectJsonError(ClientsRotate, [id], 'Couldn\'t find that OAuth client.')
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
      const cmd = new ClientsRotate([id, '--shell'], await getConfig()) as unknown as {_run(): Promise<unknown>}

      const {stdout} = await captureOutput(async () => {
        await cmd._run()
      })

      expect(ansis.strip(stdout)).to.equal('HEROKU_OAUTH_ID=f6e8d969-129f-42d2-854b-c2eca9d5a42e\nHEROKU_OAUTH_SECRET=fake-rotated-secret-9999\n')
    })
  })
})
