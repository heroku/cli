import {runCommand} from '@heroku-cli/test-utils'
import {hux} from '@heroku/heroku-cli-util'
import {NotFoundError} from '@heroku/heroku-fetch'
import {AddonAttachmentAmbiguousError, AddonAttachmentNotFoundError} from '@heroku/sdk/resources/platform/add-on-attachment'
import {expect} from 'chai'
import nock from 'nock'
import fs from 'node:fs/promises'
import path from 'node:path'
import {SinonStub, stub} from 'sinon'

import Cmd from '../../../../src/commands/addons/open.js'
import * as sdkFixtures from '../../../fixtures/addons/sdk-fixtures.js'
import {expectJsonError, expectJsonSnapshot} from '../../../helpers/json-snapshot.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'

describe('The addons:open command', function () {
  let urlOpenerStub: SinonStub
  let sdkMock: MockSDK
  let attachmentResolveStub: SinonStub
  let resolveStub: SinonStub

  beforeEach(function () {
    urlOpenerStub = stub(hux, 'openUrl').resolves(true)
    attachmentResolveStub = stub()
    resolveStub = stub()
    sdkMock = mockSDKPlatform({
      addOn: {resolve: resolveStub},
      addOnAttachment: {resolve: attachmentResolveStub},
    })
  })

  afterEach(function () {
    urlOpenerStub.reset()
    urlOpenerStub.restore()
    sdkMock.restore()
    nock.cleanAll()
  })

  it('should only print the url when --show-url is used', async function () {
    attachmentResolveStub.rejects(new AddonAttachmentNotFoundError())
    resolveStub.resolves({id: 'db2', web_url: 'http://db2'})

    const {stdout} = await runCommand(Cmd, [
      '--app',
      'myApp',
      '--show-url',
      'db2',
    ])
    expect(stdout).to.equal('http://db2\n')
    expect(attachmentResolveStub.calledWith('myApp', 'db2')).to.be.true
    expect(resolveStub.calledWith('db2', {appIdentity: 'myApp'})).to.be.true
  })

  it('should open an attached addon, by slug, with the correct `context_app`.', async function () {
    // Restored pre-SDK intent: for a SHARED add-on attached to more than one
    // app, opening from a non-billing app must use that attachment's
    // context-scoped web_url — NOT the add-on's own (billing-app) dashboard.
    // Regression guard: the single addOnAttachment.resolve call carries the
    // context-scoped web_url directly, so addOn.resolve must NOT be hit.
    attachmentResolveStub.resolves({
      addon: {app: {id: 'x'}, id: 'c7c9cf20-ec87-11e5-aea4-0002a5d5c51b'},
      web_url: 'http://myapp-2-slowdb',
    })

    const {stdout} = await runCommand(Cmd, [
      '--app',
      'myapp-2',
      'slowdb',
    ])
    expect(urlOpenerStub.calledOnceWithExactly('http://myapp-2-slowdb', {prompt: false})).to.be.true
    expect(stdout).to.equal('')
    expect(attachmentResolveStub.calledWith('myapp-2', 'slowdb')).to.be.true
    expect(resolveStub.called).to.be.false
  })

  describe('should open the specified addon', function () {
    afterEach(function () {
      delete process.env.HEROKU_SUDO
    })

    it('url via the standard happy path.', async function () {
      attachmentResolveStub.resolves({web_url: 'https://heroku.com'})

      const {stdout} = await runCommand(Cmd, [
        '--app',
        'myApp',
        'redis-321',
      ])
      expect(urlOpenerStub.calledOnceWithExactly('https://heroku.com', {prompt: false})).to.be.true
      expect(stdout).to.equal('')
      // addOnAttachment.resolve receives the raw addon arg and app — a single call.
      expect(attachmentResolveStub.calledWith('myApp', 'redis-321')).to.be.true
      expect(resolveStub.called).to.be.false
    })

    it('url when "::" exists in the addon_attachment.', async function () {
      attachmentResolveStub.resolves({web_url: 'https://heroku.com'})

      const {stdout} = await runCommand(Cmd, [
        '--app',
        'myApp',
        'redis::321',
      ])
      expect(urlOpenerStub.calledOnceWithExactly('https://heroku.com', {prompt: false})).to.be.true
      expect(stdout).to.equal('')
      expect(attachmentResolveStub.calledWith('myApp', 'redis::321')).to.be.true
      expect(resolveStub.called).to.be.false
    })

    it('falls back to resolve when the attachment has no web_url', async function () {
      // The source explicitly guards on `attachment?.web_url` — a null web_url
      // means we can't open a context-scoped dashboard, so resolve the add-on
      // for its own web_url.
      attachmentResolveStub.resolves({web_url: null})
      resolveStub.resolves({web_url: 'http://fallback'})

      const {stdout} = await runCommand(Cmd, [
        '--app',
        'myApp',
        '--show-url',
        'redis-321',
      ])
      expect(stdout).to.equal('http://fallback\n')
      expect(attachmentResolveStub.calledWith('myApp', 'redis-321')).to.be.true
      expect(resolveStub.calledWith('redis-321', {appIdentity: 'myApp'})).to.be.true
    })

    it('falls through to a direct resolve when addOnAttachment.resolve throws a plain 404', async function () {
      // addOnAttachment.resolve can surface a non-AddonAttachmentNotFoundError
      // 404 (statusCode 404). isNotFound() must recognize it so we swallow it
      // and resolve the add-on directly rather than rethrowing.
      attachmentResolveStub.rejects(new NotFoundError(new Response('', {status: 404})))
      resolveStub.resolves({name: 'db2', web_url: 'http://db2'})

      const {stdout} = await runCommand(Cmd, [
        '--app',
        'myApp',
        '--show-url',
        'db2',
      ])
      expect(stdout).to.equal('http://db2\n')
      expect(resolveStub.calledWith('db2', {appIdentity: 'myApp'})).to.be.true
    })

    it('falls through to a direct resolve when addOnAttachment.resolve throws an ambiguous match', async function () {
      attachmentResolveStub.rejects(new AddonAttachmentAmbiguousError([
        {name: 'DATABASE_URL'},
        {name: 'HEROKU_POSTGRESQL_PINK_URL'},
      ] as never))
      resolveStub.resolves({name: 'db2', web_url: 'http://db2'})

      const {stdout} = await runCommand(Cmd, [
        '--app',
        'myApp',
        '--show-url',
        'db2',
      ])
      expect(stdout).to.equal('http://db2\n')
      expect(resolveStub.calledWith('db2', {appIdentity: 'myApp'})).to.be.true
    })

    it('rethrows non-404 errors from addOnAttachment.resolve', async function () {
      // Anything that is neither AddonAttachmentNotFoundError,
      // AddonAttachmentAmbiguousError, nor a plain 404 must propagate.
      attachmentResolveStub.rejects(Object.assign(new Error('Boom'), {statusCode: 500}))

      const {error} = await runCommand(Cmd, [
        '--app',
        'myApp',
        '--show-url',
        'db2',
      ])
      expect(error?.message).to.equal('Boom')
      expect(resolveStub.called).to.be.false
    })

    it('url using sudo via sso.', async function () {
      process.env.HEROKU_SUDO = 'true'
      const api = nock('https://api.heroku.com:443')
        .get('/apps/myapp/addons/db2/sso')
        .reply(200, {action: 'exampleURL', method: 'get'})

      const {stdout} = await runCommand(Cmd, [
        '--app',
        'myapp',
        '--show-url',
        'db2',
      ])
      expect(urlOpenerStub.calledOnceWithExactly('exampleURL', {prompt: false})).to.be.true
      expect(stdout).to.equal('')
      return api.done()
    })

    it('file path using sudo via sso.', async function () {
      process.env.HEROKU_SUDO = 'true'
      const api = nock('https://api.heroku.com:443')
        .get('/apps/myapp/addons/db2/sso')
        .reply(200, {action: 'exampleURL', method: 'post'})

      const {stdout} = await runCommand(Cmd, [
        '--app',
        'myapp',
        '--show-url',
        'db2',
      ])
      const [lastArg] = urlOpenerStub.getCall(0).args
      const normalizedPath = String(lastArg).replaceAll('/', path.sep)
      expect(lastArg).to.match(/^file:/)
      expect(stdout).to.equal('')

      const file = await fs.readFile(normalizedPath.replace(`file:${path.sep}${path.sep}`, ''))
      const html = file.toString()
      expect(html).to.contain('Opening db2 on myapp...')
      expect(html).not.to.contain('googleapis.com')
      expect(html).to.contain('DOMContentLoaded')
      expect(html).to.contain('form.submit()')
      return api.done()
    })
  })

  it('exits 1 when the browser launcher can\'t be started', async function () {
    attachmentResolveStub.resolves({addon: {app: {id: 'x'}, id: 'db2'}, web_url: 'http://db2'})
    urlOpenerStub.resolves(false)

    const {error} = await runCommand(Cmd, ['--app', 'myApp', 'db2'])

    expect(error?.oclif?.exit).to.equal(1)
  })

  it('errors when the add-on has no web dashboard', async function () {
    attachmentResolveStub.rejects(new AddonAttachmentNotFoundError())
    resolveStub.resolves({id: 'db2', name: 'db2', web_url: null})

    const {error, stdout} = await runCommand(Cmd, ['--app', 'myApp', '--show-url', 'db2'])

    expect(error?.message).to.contain('db2')
    expect(error?.message).to.contain('doesn\'t have a web dashboard.')
    expect(stdout).to.equal('')
    expect(urlOpenerStub.called).to.be.false
  })

  describe('--json', function () {
    afterEach(function () {
      delete process.env.HEROKU_SUDO
    })

    it('returns the dashboard URL without opening the browser', async function () {
      attachmentResolveStub.resolves(sdkFixtures.attachment)

      await expectJsonSnapshot(this, Cmd, ['--app', 'example', 'postgresql-curved-12345'])
      expect(urlOpenerStub.called).to.be.false
    })

    it('fails when the add-on has no web dashboard', async function () {
      attachmentResolveStub.rejects(new AddonAttachmentNotFoundError())
      resolveStub.resolves({id: 'db2', name: 'db2', web_url: null})

      await expectJsonError(Cmd, ['--app', 'example', 'db2'], 'db2 doesn\'t have a web dashboard.')
      expect(urlOpenerStub.called).to.be.false
    })

    it('fails when HEROKU_SUDO is set', async function () {
      process.env.HEROKU_SUDO = '1'

      await expectJsonError(Cmd, ['--app', 'example', 'postgresql-curved-12345'], 'addons:open doesn\'t support --json when HEROKU_SUDO is set.')
      expect(urlOpenerStub.called).to.be.false
    })
  })
})
