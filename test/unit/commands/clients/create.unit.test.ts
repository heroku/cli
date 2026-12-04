import type {OauthClient} from '@heroku/types/3.sdk'

import {captureOutput, runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import ClientsCreate from '../../../../src/commands/clients/create.js'
import {awesomeClient} from '../../../fixtures/clients/fixtures.js'
import {expectJsonError, expectJsonSnapshot, runCommandJson} from '../../../helpers/json-snapshot.js'
import {getConfig} from '../../../helpers/test-instances.js'

type FakePlatform = {
  oauthClient: {create: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthClient: {create: sinon.stub()},
  }
}

describe('clients:create', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    fakePlatform.oauthClient.create.resolves(awesomeClient)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('creates the client and outputs id and secret', async function () {
    const {stderr, stdout} = await runCommand(ClientsCreate, ['awesome', 'https://myapp.com'])

    expect(stdout).to.equal('HEROKU_OAUTH_ID=f6e8d969-129f-42d2-854b-c2eca9d5a42e\nHEROKU_OAUTH_SECRET=fake-client-secret-0000\n')
    expect(stderr).to.contain('Creating awesome... done\n')
    expect(fakePlatform.oauthClient.create.calledOnceWithExactly({
      name: 'awesome',
      redirect_uri: 'https://myapp.com',
    })).to.equal(true)
  })

  it('outputs the same shell format with --shell', async function () {
    const {stdout} = await runCommand(ClientsCreate, ['awesome', 'https://myapp.com', '--shell'])

    expect(stdout).to.equal('HEROKU_OAUTH_ID=f6e8d969-129f-42d2-854b-c2eca9d5a42e\nHEROKU_OAUTH_SECRET=fake-client-secret-0000\n')
  })

  it('rejects an insecure redirect URL before calling the API', async function () {
    const {error} = await runCommand(ClientsCreate, ['awesome', 'http://myapp.com'])

    expect(error?.message).to.contain('Unsupported callback URL')
    expect(fakePlatform.oauthClient.create.called).to.equal(false)
  })

  describe('--json', function () {
    it('returns the created SDK client', async function () {
      const {json} = await expectJsonSnapshot<OauthClient>(this, ClientsCreate, ['awesome', 'https://myapp.com'])

      expect(json).to.deep.equal(awesomeClient)
    })

    it('no longer accepts -j', async function () {
      const {error} = await runCommand(ClientsCreate, ['awesome', 'https://myapp.com', '-j'])

      expect(error?.message).to.contain('Nonexistent flag: -j')
      expect(fakePlatform.oauthClient.create.called).to.equal(false)
    })

    it('rejects --shell with --json', async function () {
      const {exitCode, json} = await runCommandJson<{error: {message: string}}>(ClientsCreate, ['awesome', 'https://myapp.com', '--shell'])

      expect(exitCode).to.equal(2)
      expect(json.error.message).to.contain('--json=true cannot also be provided when using --shell')
      expect(fakePlatform.oauthClient.create.called).to.equal(false)
    })

    it('renders an API error as a JSON error document', async function () {
      fakePlatform.oauthClient.create.rejects(new Error('Couldn\'t find that OAuth client.'))

      await expectJsonError(ClientsCreate, ['awesome', 'https://myapp.com'], 'Couldn\'t find that OAuth client.')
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
      const cmd = new ClientsCreate(['awesome', 'https://myapp.com', '--shell'], await getConfig()) as unknown as {_run(): Promise<unknown>}

      const {stdout} = await captureOutput(async () => {
        await cmd._run()
      })

      expect(ansis.strip(stdout)).to.equal('HEROKU_OAUTH_ID=f6e8d969-129f-42d2-854b-c2eca9d5a42e\nHEROKU_OAUTH_SECRET=fake-client-secret-0000\n')
    })
  })
})
