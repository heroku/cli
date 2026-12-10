import {runCommand} from '@heroku-cli/test-utils'
import {type BuildpackBody, BuildpackRegistry} from '@heroku/buildpack-registry'
import {BuildpackAlreadySetError} from '@heroku/sdk/extensions/platform'
import {expect} from 'chai'
import {stub} from 'sinon'

import BuildpacksAdd from '../../../../src/commands/buildpacks/add.js'
import {BuildpackCommand} from '../../../../src/lib/buildpacks/buildpacks.js'
import {Fixture} from '../../../helpers/buildpacks/fixture.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'

const installed = (url: string, ordinal: number, name?: string) => ({
  buildpack: {url, ...(name !== undefined && {name})},
  ordinal,
})

describe('buildpacks:add', function () {
  let sdkMock: MockSDK

  afterEach(function () {
    sdkMock?.restore()
  })

  it('resolves a registry name, shares the read snapshot, and returns SDK data', async function () {
    const snapshot = [installed('https://example.com/existing.tgz', 0)]
    const result = [...snapshot, installed('https://buildpack-registry.s3.amazonaws.com/buildpacks/hone/test.tgz', 1, 'hone/test')]
    const listStub = stub().resolves(snapshot)
    const addStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registry = Fixture.buildpack({blob_url: 'https://buildpack-registry.s3.amazonaws.com/buildpacks/hone/test.tgz', name: 'test', namespace: 'hone'})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({
      json: async () => registry,
      ok: true,
    } as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      const {result: returned, stderr, stdout} = await runCommand(BuildpacksAdd, ['hone/test', '-a', 'example'])

      expect(listStub.calledOnceWith('example', {generation: 'cedar'})).to.be.true
      expect(addStub.calledOnce).to.be.true
      expect(addStub.firstCall.args[0]).to.equal('example')
      expect(addStub.firstCall.args[1]).to.include({buildpack: registry.blob_url, originalBuildpack: 'hone/test'})
      expect(addStub.firstCall.args[1]).not.to.have.property('index')
      expect(addStub.firstCall.args[1].installations).to.equal(snapshot)
      expect(returned).to.equal(result)
      expect(stderr).to.equal('')
      expect(stdout).to.equal('Buildpack added. Next release on ⬢ example will use:\n  1. https://example.com/existing.tgz\n  2. hone/test\nRun git push heroku main to create a new release using these buildpacks.\n')
    } finally {
      registryStub.restore()
    }
  })

  it('reports invalid slug before registry lookup', async function () {
    const listStub = stub().resolves([])
    const addStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})

    const {error} = await runCommand(BuildpacksAdd, ['not-a-slug', '-a', 'example'])

    expect(error?.message).to.include("Could not find the buildpack 'not-a-slug'.")
    expect(addStub.called).to.be.false
  })

  it('reports registry 404 without mutating the app', async function () {
    const listStub = stub().resolves([])
    const addStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({status: 404} as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      const {error} = await runCommand(BuildpacksAdd, ['hone/test', '-a', 'example'])

      expect(error?.message).to.include('hone/test is not in the buildpack registry.')
      expect(addStub.called).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  it('reports registry server errors', async function () {
    const listStub = stub().resolves([])
    const addStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    } as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      const {error} = await runCommand(BuildpacksAdd, ['heroku/ruby', '-a', 'example'])

      expect(error?.message).to.include('500: Internal Server Error')
      expect(addStub.called).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  it('rejects non-integer index before API requests', async function () {
    const listStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {add: stub(), list: listStub}})

    const {error} = await runCommand(BuildpacksAdd, ['https://example.com/buildpack.tgz', '-i', 'notinteger', '-a', 'example'])

    expect(error?.message).to.include('Parsing --index')
    expect(listStub.called).to.be.false
  })

  it('keeps already-installed error precedence when registry lookup returns 404', async function () {
    const snapshot = [installed('urn:buildpack:hone/test', 0)]
    const listStub = stub().resolves(snapshot)
    const addStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({status: 404} as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      const {error} = await runCommand(BuildpacksAdd, ['hone/test', '-a', 'example'])

      expect(error?.message).to.include('The buildpack hone/test is already set on your app.')
      expect(addStub.called).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  it('does not resolve duplicate URL through the registry', async function () {
    const url = 'https://github.com/foobar/foobar'
    const listStub = stub().resolves([installed(url, 0)])
    const addStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})

    const {error} = await runCommand(BuildpacksAdd, [url, '-a', 'example'])

    expect(error?.message).to.include(`The buildpack ${url} is already set on your app.`)
    expect(addStub.called).to.be.false
  })

  it('inserts at a matched CLI ordinal’s array position', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 2)]
    const listStub = stub().resolves(snapshot)
    const addStub = stub().resolves(snapshot)
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse(Fixture.buildpack({blob_url: 'https://example.com/new.tgz'})))

    try {
      await runCommand(BuildpacksAdd, ['hone/test', '-i', '3', '-a', 'example'])

      expect(addStub.calledOnce).to.be.true
      expect(addStub.args[0][1].index).to.equal(1)
    } finally {
      registryStub.restore()
    }
  })

  it('omits index when no --index is given so the SDK appends', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0)]
    const listStub = stub().resolves(snapshot)
    const addStub = stub().resolves(snapshot)
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse(Fixture.buildpack({blob_url: 'https://example.com/new.tgz'})))

    try {
      await runCommand(BuildpacksAdd, ['hone/test', '-a', 'example'])

      expect(addStub.calledOnce).to.be.true
      expect(addStub.args[0][1]).not.to.have.property('index')
    } finally {
      registryStub.restore()
    }
  })

  it('appends when the positive CLI ordinal is not present', async function () {
    // ordinals [0, 5] -> array positions [0, 1]. CLI -i 2 matches no ordinal+1, so the miss
    // maps to snapshot.length (2). A broken lookup that returned position 1 would fail here.
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 5)]
    const listStub = stub().resolves(snapshot)
    const addStub = stub().resolves(snapshot)
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse(Fixture.buildpack({blob_url: 'https://example.com/new.tgz'})))
    const findIndexSpy = stub(BuildpackCommand.prototype, 'findIndex').callThrough()

    try {
      await runCommand(BuildpacksAdd, ['hone/test', '-i', '2', '-a', 'example'])

      expect(findIndexSpy.returnValues[0]).to.equal(-1)
      expect(addStub.calledOnce).to.be.true
      expect(addStub.args[0][1].index).to.equal(2)
    } finally {
      findIndexSpy.restore()
      registryStub.restore()
    }
  })

  it('reports a name-only installed buildpack as already set and never calls add', async function () {
    const snapshot = [installed('urn:buildpack:hone/test', 0, 'hone/test')]
    const listStub = stub().resolves(snapshot)
    const addStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse(Fixture.buildpack({blob_url: 'https://buildpack-registry.s3.amazonaws.com/buildpacks/hone/test.tgz'})))

    try {
      const {error} = await runCommand(BuildpacksAdd, ['hone/test', '-a', 'example'])

      expect(error?.message).to.equal('The buildpack hone/test is already set on your app.')
      expect(addStub.called).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  it('rejects adding a URL that matches a name-only installed buildpack as already set, without calling add', async function () {
    // The SDK duplicate check receives the Platform slug as resolvedIdentity, so a URL input for a
    // name-only installed record is detected before the PUT. The message names the input the user typed.
    const url = 'https://buildpack-registry.s3.amazonaws.com/buildpacks/hone/test.tgz'
    const snapshot = [installed('urn:buildpack:hone/test', 0, 'hone/test')]
    const listStub = stub().resolves(snapshot)
    const addStub = stub().callsFake(async (_app: string, options: {resolvedIdentity?: string}) => {
      // The CLI must pass the Platform slug so the SDK can match the name-only record.
      expect(options.resolvedIdentity).to.equal('hone/test')
      throw new BuildpackAlreadySetError(url)
    })
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})

    const {error} = await runCommand(BuildpacksAdd, [url, '-a', 'example'])

    expect(error?.message).to.equal(`The buildpack ${url} is already set on your app.`)
    expect(addStub.calledOnce).to.be.true
  })

  for (const index of ['-1', '0']) {
    it(`rejects explicitly supplied index ${index} before Platform or Registry I/O`, async function () {
      const listStub = stub()
      const addStub = stub()
      sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
      const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists')

      try {
        const {error} = await runCommand(BuildpacksAdd, ['hone/test', '-i', index, '-a', 'example'])

        expect(error?.message).to.include('Invalid index. Must be greater than 0.')
        expect(listStub.called).to.be.false
        expect(addStub.called).to.be.false
        expect(registryStub.called).to.be.false
      } finally {
        registryStub.restore()
      }
    })
  }

  it('returns added buildpacks as JSON', async function () {
    const result = [installed('https://github.com/heroku/heroku-buildpack-ruby', 0)]
    const listStub = stub().resolves([])
    const addStub = stub().resolves(result)
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({json: async () => Fixture.buildpack({blob_url: 'https://github.com/heroku/heroku-buildpack-ruby'}), ok: true, status: 200} as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})

    let returned: unknown
    let stderr: string
    let stdout: string
    try {
      ({result: returned, stderr, stdout} = await runCommand(BuildpacksAdd, ['https://github.com/heroku/heroku-buildpack-ruby', '-a', 'example', '--json']))
    } finally {
      registryStub.restore()
    }

    expect(returned).to.equal(result)
    expect(stderr).to.equal('')
    expect(JSON.parse(stdout)).to.deep.equal(result)
  })

  it('strips buildpack URNs from human output without changing SDK result', async function () {
    const result = [installed('urn:buildpack:heroku/ruby', 0, 'heroku/ruby')]
    const listStub = stub().resolves([])
    const addStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {add: addStub, list: listStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse({blob_url: 'urn:buildpack:heroku/ruby'}))

    try {
      const {result: returned, stdout} = await runCommand(BuildpacksAdd, ['heroku/ruby', '-a', 'example'])

      expect(returned).to.equal(result)
      expect(stdout).to.equal('Buildpack added. Next release on ⬢ example will use heroku/ruby.\nRun git push heroku main to create a new release using this buildpack.\n')
      expect(result[0].buildpack.url).to.equal('urn:buildpack:heroku/ruby')
    } finally {
      registryStub.restore()
    }
  })
})

function buildpackResponse(buildpack: Pick<BuildpackBody, 'blob_url'>): Awaited<ReturnType<BuildpackRegistry['buildpackExists']>> {
  return {
    json: async () => buildpack,
    ok: true,
    status: 200,
    statusText: 'OK',
  } as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>
}
