import {runCommand} from '@heroku-cli/test-utils'
import {type BuildpackBody, BuildpackRegistry} from '@heroku/buildpack-registry'
import ansis from 'ansis'
import {expect} from 'chai'
import {stub} from 'sinon'

import BuildpacksRemove from '../../../../src/commands/buildpacks/remove.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

const installed = (url: string, ordinal: number, name?: string) => ({buildpack: {url, ...(name !== undefined && {name})}, ordinal})

describe('buildpacks:remove', function () {
  let sdkMock: MockSDK

  afterEach(function () {
    sdkMock?.restore()
  })

  it('removes one buildpack and passes the same configured list snapshot', async function () {
    const snapshot = [installed('https://github.com/heroku/heroku-buildpack-ruby', 0)]
    const result = {cleared: true, installations: []}
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {result: returned, stdout} = await runCommand(BuildpacksRemove, ['-i', '1', '-a', 'example'])

    expect(removeStub.calledOnce).to.be.true
    expect(removeStub.firstCall.args[0]).to.equal('example')
    expect(removeStub.firstCall.args[1]).to.include({checkConfigVars: true, index: 0})
    expect(removeStub.firstCall.args[1].installations).to.equal(snapshot)
    expect(returned).to.equal(result)
    expect(stdout).to.equal('Buildpack removed. Next release on ⬢ example will detect buildpacks normally.\n')
  })

  it('preserves warning text returned when last installation is removed', async function () {
    const warning = 'LANGUAGE_PACK_URL'
    const snapshot = [installed('https://github.com/heroku/heroku-buildpack-ruby', 0)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves({cleared: true, configVarWarning: warning, installations: []})
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {stderr, stdout} = await runCommand(BuildpacksRemove, ['-i', '1', '-a', 'example'])

    expect(stdout).to.equal('Buildpack removed.\n')
    expect(unwrap(stderr)).to.equal('Warning: The LANGUAGE_PACK_URL config var is still set and will be used for the next release\n')
  })

  it('removes by registry name after resolving the configured URL', async function () {
    const snapshot = [installed('urn:buildpack:heroku/ruby', 0, 'heroku/ruby')]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves({cleared: true, installations: []})
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => buildpackResponse({blob_url: 'https://buildpack-registry.s3.amazonaws.com/buildpacks/heroku/ruby.tgz'}))

    try {
      const {stderr, stdout} = await runCommand(BuildpacksRemove, ['heroku/ruby', '-a', 'example'])

      expect(removeStub.firstCall.args[1]).to.include({checkConfigVars: true, index: 0})
      expect(removeStub.firstCall.args[1].installations).to.equal(snapshot)
      expect(stderr).to.equal('')
      expect(stdout).to.equal('Buildpack removed. Next release on ⬢ example will detect buildpacks normally.\n')
    } finally {
      registryStub.restore()
    }
  })

  it('removes by registry name when lookup returns 404 and installed URN matches', async function () {
    const snapshot = [installed('urn:buildpack:hone/test', 0)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves({cleared: true, installations: []})
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({status: 404} as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))

    try {
      await runCommand(BuildpacksRemove, ['hone/test', '-a', 'example'])
      expect(removeStub.calledOnce).to.be.true
    } finally {
      registryStub.restore()
    }
  })

  it('preserves no-buildpacks error before selector lookup', async function () {
    const listStub = stub().resolves([])
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['https://github.com/bar/bar', '-a', 'example'])

    expect(ansis.strip(error?.message || '')).to.include('No buildpacks were found. Next release on ⬢ example will detect buildpack normally.')
    expect(removeStub.called).to.be.false
  })

  it('checks positive index range before attempting ordinal lookup', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['-i', '2', '-a', 'example'])

    expect(error?.message).to.include('Invalid index. Only valid value is 1.')
    expect(removeStub.called).to.be.false
  })

  it('preserves positive index range error when index exceeds a multi-item list', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 1)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['-i', '3', '-a', 'example'])

    expect(error?.message).to.include('Invalid index. Please choose a value between 1 and 2')
    expect(removeStub.called).to.be.false
  })

  it('uses unchanged not-found error after valid positive range', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 2)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['-i', '2', '-a', 'example'])

    expect(error?.message).to.include('Buildpack not found. Nothing was removed.')
    expect(removeStub.called).to.be.false
  })

  it('removes the item matching a gapped CLI ordinal, not the array position', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/third.tgz', 2), installed('https://example.com/fourth.tgz', 3)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves({cleared: false, installations: [snapshot[0], snapshot[2]]})
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['-i', '3', '-a', 'example'])

    expect(error).to.be.undefined
    expect(removeStub.calledOnce).to.be.true
    expect(removeStub.args[0][1].index).to.equal(1)
  })

  it('preserves range error before ordinal lookup for gapped ordinals', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/third.tgz', 2)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['-i', '3', '-a', 'example'])

    expect(error?.message).to.include('Invalid index. Please choose a value between 1 and 2')
    expect(removeStub.called).to.be.false
  })

  it('preserves URL not-found error', async function () {
    const listStub = stub().resolves([installed('https://example.com/first.tgz', 0)])
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['https://example.com/missing.tgz', '-a', 'example'])

    expect(error?.message).to.include('Buildpack not found. Nothing was removed.')
    expect(removeStub.called).to.be.false
  })

  it('rejects non-integer index during parsing before Platform I/O', async function () {
    const listStub = stub()
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['-i', 'notinteger', '-a', 'example'])

    expect(error?.message).to.include('Parsing --index')
    expect(listStub.called).to.be.false
    expect(removeStub.called).to.be.false
  })

  it('uses returned array position for matching CLI ordinal when it is in range', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 1)]
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves({cleared: false, installations: [snapshot[0]]})
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    await runCommand(BuildpacksRemove, ['-i', '2', '-a', 'example'])

    expect(removeStub.firstCall.args[1].index).to.equal(1)
  })

  it('rejects zero before Platform I/O, including zero plus URL', async function () {
    const listStub = stub()
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['https://example.com/buildpack.tgz', '-i', '0', '-a', 'example'])

    expect(error?.message).to.include('Invalid index. Must be greater than 0.')
    expect(listStub.called).to.be.false
    expect(removeStub.called).to.be.false
  })

  it('rejects negative index before Platform I/O', async function () {
    const listStub = stub()
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {error} = await runCommand(BuildpacksRemove, ['-i', '-1', '-a', 'example'])

    expect(error?.message).to.include('Invalid index. Must be greater than 0.')
    expect(listStub.called).to.be.false
    expect(removeStub.called).to.be.false
  })

  it('requires exactly one selector', async function () {
    const listStub = stub()
    const removeStub = stub()
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const both = await runCommand(BuildpacksRemove, ['https://example.com/buildpack.tgz', '-i', '1', '-a', 'example'])
    const neither = await runCommand(BuildpacksRemove, ['-a', 'example'])

    expect(both.error?.message).to.include('Please choose either index or Buildpack, but not both.')
    expect(neither.error?.message).to.include('Usage: heroku buildpacks:remove [BUILDPACK_URL]. Must specify a buildpack to remove, either by index or URL.')
    expect(listStub.called).to.be.false
  })

  it('returns SDK installations as JSON and disables config checks', async function () {
    const snapshot = [installed('https://example.com/first.tgz', 0), installed('https://example.com/second.tgz', 1)]
    const result = {cleared: false, installations: [snapshot[0]]}
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {result: returned, stderr, stdout} = await runCommand(BuildpacksRemove, ['https://example.com/second.tgz', '-a', 'example', '--json'])

    expect(removeStub.firstCall.args[1]).to.include({checkConfigVars: false})
    expect(returned).to.equal(result)
    expect(stderr).to.equal('')
    expect(JSON.parse(stdout)).to.deep.equal(result.installations)
  })

  it('strips buildpack URNs from remove human output without changing SDK result', async function () {
    const installations = [installed('urn:buildpack:heroku/ruby', 0, 'heroku/ruby')]
    const result = {cleared: false, installations}
    const listStub = stub().resolves([installed('https://example.com/first.tgz', 0), ...installations])
    const removeStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {result: returned, stdout} = await runCommand(BuildpacksRemove, ['-i', '1', '-a', 'example'])

    expect(returned).to.equal(result)
    expect(stdout).to.equal('Buildpack removed. Next release on ⬢ example will use heroku/ruby.\nRun git push heroku main to create a new release using this buildpack.\n')
    expect(result.installations[0].buildpack.url).to.equal('urn:buildpack:heroku/ruby')
  })

  it('strips buildpack URNs from remove JSON without changing SDK result', async function () {
    const installations = [installed('urn:buildpack:heroku/ruby', 0, 'heroku/ruby')]
    const result = {cleared: false, installations}
    const listStub = stub().resolves(installations)
    const removeStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {result: returned, stdout} = await runCommand(BuildpacksRemove, ['-i', '1', '-a', 'example', '--json'])

    expect(returned).to.equal(result)
    expect(JSON.parse(stdout)).to.deep.equal([installed('heroku/ruby', 0, 'heroku/ruby')])
    expect(result.installations[0].buildpack.url).to.equal('urn:buildpack:heroku/ruby')
  })

  it('outputs empty JSON and disables config checks after last removal', async function () {
    const snapshot = [installed('https://example.com/only.tgz', 0)]
    const result = {cleared: true, installations: []}
    const listStub = stub().resolves(snapshot)
    const removeStub = stub().resolves(result)
    sdkMock = mockSDKPlatform({buildpack: {list: listStub, remove: removeStub}})

    const {result: returned, stderr, stdout} = await runCommand(BuildpacksRemove, ['-i', '1', '-a', 'example', '--json'])

    expect(removeStub.firstCall.args[1]).to.include({checkConfigVars: false})
    expect(returned).to.equal(result)
    expect(stderr).to.equal('')
    expect(JSON.parse(stdout)).to.deep.equal([])
  })
})

function buildpackResponse(buildpack: Partial<BuildpackBody>): Awaited<ReturnType<BuildpackRegistry['buildpackExists']>> {
  return {
    json: async () => buildpack,
    ok: true,
    status: 200,
    statusText: 'OK',
  } as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>
}
