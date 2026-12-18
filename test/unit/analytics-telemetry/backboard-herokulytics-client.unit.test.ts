import {APIClient} from '@heroku-cli/command'
import {Config} from '@oclif/core'
import {expect} from 'chai'
import nock from 'nock'
import {mkdtempSync, rmSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as sinon from 'sinon'

import AnalyticsCommand, {AnalyticsInterface, apiClientConfig} from '../../../src/lib/analytics-telemetry/backboard-herokulytics-client.js'
import HerokulyticsConfig from '../../../src/lib/analytics-telemetry/herokulytics-config.js'
import {type HerokulyticsConfigFields} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {stubCredentialManager} from '../../helpers/credential-manager-stub.js'

const mockCommand = {
  id: 'login',
  plugin: {
    name: 'foo',
    version: '123',
  },
}

const mockInvalidCommand = {
  id: 'login',
}

function createBackboardMock(expectedGetter: (data: AnalyticsInterface) => any, actual: any) {
  const backboard = nock('https://backboard.heroku.com/', {
    reqheaders: {
      'user-agent': '@oclif/command/1.5.6 darwin-x64 node-v10.2.1',
    },
  })
    .get('/hamurai')
    .query(({data: analyticsData}) => {
      const data: AnalyticsInterface = JSON.parse(Buffer.from(analyticsData as string, 'base64').toString())
      const expected = expectedGetter(data)
      expect(expected).to.eq(actual)
      return true
    })
    .reply(200)

  return backboard
}

async function runAnalyticsTest(expectedCbk: (data: AnalyticsInterface) => any, actual: any) {
  const config = await Config.load()
  config.platform = 'win32'
  config.shell = 'fish'
  config.version = '1'
  config.userAgent = '@oclif/command/1.5.6 darwin-x64 node-v10.2.1'
  config.name = 'heroku'
  const analytics = new AnalyticsCommand(config)

  const backboard = createBackboardMock(expectedCbk, actual)
  await analytics.send({
    Command: mockCommand as any,
  })
  backboard.done()
}

describe('analytics (error handling)', function () {
  let sandbox: any

  before(async function () {
    sandbox = sinon.createSandbox()
    sandbox.stub(HerokulyticsConfig.prototype, 'install').get(() => 'abcde')
  })

  after(function () {
    sandbox.restore()
  })

  it('does not show an error on console when backboard has an error (with authorizationToken)', async function () {
    const originalApiKey = process.env.HEROKU_API_KEY
    delete process.env.HEROKU_API_KEY

    const credentialManagerStub = stubCredentialManager({
      getAuth: () => Promise.resolve({account: 'test@example.com', token: 'test-token'}),
    })

    const backboard = nock('https://backboard.heroku.com/', {
      reqheaders: {authorization: 'Bearer test-token'},
    })
      .get('/hamurai')
      .query(() => true)
      .reply(500)

    const config = await Config.load()
    config.platform = 'win32'
    config.shell = 'fish'
    config.version = '1'
    config.userAgent = '@oclif/command/1.5.6 darwin-x64 node-v10.2.1'
    config.name = 'heroku'
    const analytics = new AnalyticsCommand(config)

    try {
      await analytics.send({
        Command: mockCommand as any,
      })
    } catch {
      throw new Error('Expected analytics.send to catch error')
    } finally {
      backboard.done()
      credentialManagerStub.restore()
      if (originalApiKey !== undefined) process.env.HEROKU_API_KEY = originalApiKey
    }
  })

  it('does not show an error on console when backboard has an error (without authorizationToken)', async function () {
    const originalApiKey = process.env.HEROKU_API_KEY
    delete process.env.HEROKU_API_KEY

    const credentialManagerStub = stubCredentialManager({
      getAuth: () => Promise.resolve({account: undefined, token: undefined}),
    })

    const backboard = nock('https://backboard.heroku.com/', {
      badheaders: ['authorization'],
    })
      .get('/hamurai')
      .query(() => true)
      .reply(500)

    const config = await Config.load()
    config.platform = 'win32'
    config.shell = 'fish'
    config.version = '1'
    config.userAgent = '@oclif/command/1.5.6 darwin-x64 node-v10.2.1'
    config.name = 'heroku'
    const analytics = new AnalyticsCommand(config)

    try {
      await analytics.send({
        Command: mockCommand as any,
      })
    } catch {
      throw new Error('Expected analytics.send to catch error')
    } finally {
      backboard.done()
      credentialManagerStub.restore()
      if (originalApiKey !== undefined) process.env.HEROKU_API_KEY = originalApiKey
    }
  })

  it('does not record if plugin is not present', async function () {
    const config = await Config.load()
    config.platform = 'win32'
    config.shell = 'fish'
    config.version = '1'
    config.userAgent = '@oclif/command/1.5.6 darwin-x64 node-v10.2.1'
    config.name = 'heroku'
    const analytics = new AnalyticsCommand(config)

    try {
      await analytics.send({
        Command: mockInvalidCommand as any,
      })
    } catch {
      throw new Error('Expected analytics.send to catch error')
    }
  })
})

describe('analytics', function () {
  let sandbox: any

  before(async function () {
    sandbox = sinon.createSandbox()
    sandbox.stub(HerokulyticsConfig.prototype, 'install').get(() => 'abcde')
  })

  after(function () {
    sandbox.restore()
  })

  it('emits source', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.source, 'cli')
  })

  it('emits event', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.event, 'login')
  })

  it('emits property cli', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.cli, 'heroku')
  })

  it('emits property command', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.command, 'login')
  })

  it('emits property completion', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.completion, 0)
  })

  it('emits property version', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.version, '1')
  })

  it('emits property plugin', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.plugin, 'foo')
  })

  it('emits property plugin_version', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.plugin_version, '123')
  })

  it('emits property os', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.os, 'win32')
  })

  it('emits property shell', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.shell, 'fish')
  })

  it('emits property valid', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.valid, true)
  })

  it('emits property language', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.language, 'node')
  })

  it('emits property install_id', async function () {
    await runAnalyticsTest((d: AnalyticsInterface) => d.properties.install_id, 'abcde')
  })

  it('includes MCP version in version string when in MCP mode', async function () {
    const originalMcpMode = process.env.HEROKU_MCP_MODE
    const originalMcpVersion = process.env.HEROKU_MCP_SERVER_VERSION
    process.env.HEROKU_MCP_MODE = 'true'
    process.env.HEROKU_MCP_SERVER_VERSION = '1.2.3'

    try {
      await runAnalyticsTest(
        (d: AnalyticsInterface) => d.properties.version,
        '1 (MCP 1.2.3)', // '1' is the version set in runAnalyticsTest
      )
    } finally {
      process.env.HEROKU_MCP_MODE = originalMcpMode
      process.env.HEROKU_MCP_SERVER_VERSION = originalMcpVersion
    }
  })
})

describe('analytics without a loaded config', function () {
  let tmpDir: string
  let fields: HerokulyticsConfigFields
  let savedApiKey: string | undefined

  beforeEach(function () {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'herokulytics-client-test-'))
    // What the prerun hook sends the worker, with directories of its own.
    fields = {
      cacheDir: path.join(tmpDir, 'cache'),
      configDir: path.join(tmpDir, 'config'),
      dataDir: tmpDir,
      name: 'heroku',
      platform: 'linux',
      shell: 'bash',
      skipAnalyticsEnv: undefined,
      userAgent: 'heroku/1.0.0 linux-x64 node-v22.0.0',
      version: '1.0.0',
    }
    savedApiKey = process.env.HEROKU_API_KEY
    // Otherwise APIClient takes the token from it, not the stored login.
    delete process.env.HEROKU_API_KEY
  })

  afterEach(function () {
    if (savedApiKey === undefined) delete process.env.HEROKU_API_KEY
    else process.env.HEROKU_API_KEY = savedApiKey
    nock.cleanAll()
    rmSync(tmpDir, {force: true, recursive: true})
  })

  it('gives APIClient every config field it reads to find the stored login', async function () {
    // The worker builds APIClient from a few fields, not a loaded Config. A
    // @heroku-cli/command upgrade that reads another field would get
    // undefined, and could quietly stop finding the login.
    const credentialManagerStub = stubCredentialManager({
      getAuth: () => Promise.resolve({account: 'test@example.com', token: 'test-token'}),
    })
    const given = apiClientConfig(fields)
    const read = new Set<string>()
    const recorder = new Proxy(given, {
      get(target, key, receiver) {
        if (typeof key === 'string') read.add(key)
        return Reflect.get(target, key, receiver)
      },
    })

    try {
      const heroku = new APIClient(recorder)
      await heroku.getAuth()
      expect(heroku.auth).to.equal('test-token')
    } finally {
      credentialManagerStub.restore()
    }

    expect([...read].filter(key => !Object.hasOwn(given, key)), 'fields APIClient read but was not given').to.deep.equal([])
  })

  it('sends the token from the stored login', async function () {
    const credentialManagerStub = stubCredentialManager({
      getAuth: () => Promise.resolve({account: 'test@example.com', token: 'test-token'}),
    })
    const backboard = nock('https://backboard.heroku.com/', {reqheaders: {authorization: 'Bearer test-token'}})
      .get('/hamurai')
      .query(() => true)
      .reply(200)

    try {
      await new AnalyticsCommand(fields).send({Command: mockCommand})
      backboard.done()
    } finally {
      credentialManagerStub.restore()
    }
  })

  it('does not read the login when the user opted out', async function () {
    const getAuth = sinon.stub().resolves({account: 'test@example.com', token: 'test-token'})
    const credentialManagerStub = stubCredentialManager({getAuth})
    const backboard = nock('https://backboard.heroku.com/').get('/hamurai').query(() => true).reply(200)

    try {
      await new AnalyticsCommand({...fields, skipAnalyticsEnv: '1'}).send({Command: mockCommand})
    } finally {
      credentialManagerStub.restore()
    }

    expect(getAuth.called, 'login read').to.be.false
    expect(backboard.isDone(), 'event sent').to.be.false
  })
})
