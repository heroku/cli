import {runCommand} from '@heroku-cli/test-utils'
import {type BuildpackBody, BuildpackRegistry} from '@heroku/buildpack-registry'
import {expect} from 'chai'
import {stub} from 'sinon'

import BuildpacksSet from '../../../../src/commands/buildpacks/set.js'
import {BuildpackCommand} from '../../../../src/lib/buildpacks/buildpacks.js'
import {Fixture} from '../../../helpers/buildpacks/fixture.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'

const installed = (url: string, ordinal: number, name?: string) => ({buildpack: {url, ...(name !== undefined && {name})}, ordinal})

describe('buildpacks:set', function () {
  let sdkMock: MockSDK

  afterEach(function () {
    sdkMock?.restore()
  })

  it('sets first installation by default and preserves the tail', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 1)]
    const result = [installed('https://example.com/new.tgz', 0), snapshot[1]]
    const listStub = stub().resolves(snapshot)
    const setStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})

    const {result: returned, stdout} = await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-a', 'example'])

    expect(listStub.calledOnceWith('example', {generation: 'cedar'})).to.be.true
    expect(setStub.calledOnce).to.be.true
    expect(setStub.firstCall.args[1]).to.include({buildpack: 'https://example.com/new.tgz', index: 0})
    expect(setStub.firstCall.args[1].installations).to.equal(snapshot)
    expect(returned).to.equal(result)
    expect(stdout).to.equal('Buildpack set. Next release on ⬢ example will use:\n  1. https://example.com/new.tgz\n  2. https://example.com/second.tgz\nRun git push heroku main to create a new release using these buildpacks.\n')
  })

  it('resolves registry names through CLI and passes SDK resolved URL and raw name', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0)]
    const listStub = stub().resolves(snapshot)
    const setStub = stub().resolves(snapshot)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse(Fixture.buildpack({blob_url: 'https://example.com/hone-test.tgz'})))

    try {
      await runCommand(BuildpacksSet, ['hone/test', '-a', 'example'])

      expect(setStub.calledOnce).to.be.true
      expect(setStub.args[0][1]).to.include({buildpack: 'https://example.com/hone-test.tgz', index: 0, originalBuildpack: 'hone/test'})
      expect(setStub.args[0][1].installations).to.equal(snapshot)
    } finally {
      registryStub.restore()
    }
  })

  it('preserves duplicate error precedence for registry 404', async function () {
    const snapshot = [installed('urn:buildpack:hone/test', 0, 'hone/test')]
    const listStub = stub().resolves(snapshot)
    const setStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({status: 404} as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      const {error} = await runCommand(BuildpacksSet, ['hone/test', '-a', 'example'])

      expect(error?.message).to.include('The buildpack hone/test is already set on your app.')
      expect(setStub.called).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  it('returns registry 404 for an uninstalled valid slug', async function () {
    const listStub = stub().resolves([])
    const setStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({status: 404} as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      const {error} = await runCommand(BuildpacksSet, ['hone/test', '-a', 'example'])

      expect(error?.message).to.include('hone/test is not in the buildpack registry.')
      expect(setStub.called).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  it('passes the matched array position when ordinal exists beyond array length', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 2)]
    const listStub = stub().resolves(snapshot)
    const setStub = stub().resolves(snapshot)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})

    await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-i', '3', '-a', 'example'])

    expect(setStub.calledOnce).to.be.true
    expect(setStub.args[0][1].index).to.equal(1)
  })

  it('appends unmatched positive index to end of configured list', async function () {
    // ordinals [0, 5] -> array positions [0, 1]. CLI -i 2 matches no ordinal+1, so the miss
    // maps to snapshot.length (2). A broken lookup that returned position 1 would fail here.
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 5)]
    const listStub = stub().resolves(snapshot)
    const setStub = stub().resolves(snapshot)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})
    const findIndexSpy = stub(BuildpackCommand.prototype, 'findIndex').callThrough()

    try {
      await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-i', '2', '-a', 'example'])

      expect(findIndexSpy.returnValues[0]).to.equal(-1)
      expect(setStub.calledOnce).to.be.true
      expect(setStub.args[0][1].index).to.equal(2)
    } finally {
      findIndexSpy.restore()
    }
  })

  it('reports a name-only installed buildpack as already set and sends no PUT', async function () {
    const snapshot = [installed('urn:buildpack:hone/test', 0, 'hone/test')]
    const listStub = stub().resolves(snapshot)
    const setStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({
      json: async () => Fixture.buildpack({blob_url: 'https://buildpack-registry.s3.amazonaws.com/buildpacks/hone/test.tgz'}),
      ok: true,
    } as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      const {error} = await runCommand(BuildpacksSet, ['hone/test', '-a', 'example'])

      expect(error?.message).to.equal('The buildpack hone/test is already set on your app.')
      expect(setStub.called).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  for (const index of ['1.5', 'abc']) {
    it(`rejects non-integer index ${index} before Platform or Registry I/O`, async function () {
      const listStub = stub().resolves([])
      const setStub = stub()
      sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})

      const {error} = await runCommand(BuildpacksSet, ['hone/test', '-i', index, '-a', 'example'])

      expect(error?.message).to.include('Parsing --index')
      expect(listStub.called).to.be.false
      expect(setStub.called).to.be.false
    })
  }

  for (const index of ['-1', '0']) {
    it(`rejects explicitly supplied index ${index} before Platform or Registry I/O`, async function () {
      const listStub = stub()
      const setStub = stub()
      sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})
      const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists')

      try {
        const {error} = await runCommand(BuildpacksSet, ['hone/test', '-i', index, '-a', 'example'])

        expect(error?.message).to.include('Invalid index. Must be greater than 0.')
        // HEAD's set exited 2 via this.error for negative indexes. Index 0 is a disclosed exception; it also exits 2.
        expect(error?.oclif?.exit).to.equal(2)
        expect(listStub.called).to.be.false
        expect(setStub.called).to.be.false
        expect(registryStub.called).to.be.false
      } finally {
        registryStub.restore()
      }
    })
  }

  it('returns set buildpacks as JSON and separately returns the SDK result', async function () {
    const result = [installed('https://example.com/new.tgz', 0)]
    const listStub = stub().resolves([])
    const setStub = stub().resolves(result)
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse(Fixture.buildpack({blob_url: 'https://example.com/new.tgz'})))
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, set: setStub}})

    let returned: unknown
    let stderr: string
    let stdout: string
    try {
      ({result: returned, stderr, stdout} = await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-a', 'example', '--json']))
    } finally {
      registryStub.restore()
    }

    expect(returned).to.equal(result)
    expect(stderr).to.equal('')
    expect(JSON.parse(stdout)).to.deep.equal(result)
  })
})

function buildpackResponse(buildpack: BuildpackBody): Awaited<ReturnType<BuildpackRegistry['buildpackExists']>> {
  return {
    json: async () => buildpack,
    ok: true,
    status: 200,
    statusText: 'OK',
  } as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>
}
