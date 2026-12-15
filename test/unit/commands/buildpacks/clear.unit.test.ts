import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import {stub} from 'sinon'

import Clear from '../../../../src/commands/buildpacks/clear.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

describe('buildpacks:clear', function () {
  let sdkMock: MockSDK

  afterEach(function () {
    sdkMock?.restore()
  })

  it('clears buildpacks and preserves default output', async function () {
    const clearStub = stub().resolves({})
    sdkMock = mockSDKPlatform({buildpack: {clear: clearStub}})

    const {result, stdout} = await runCommand(Clear, ['-a', 'example'])

    expect(clearStub.calledOnceWith('example', {checkConfigVars: true})).to.be.true
    expect(result).to.deep.equal({})
    expect(stdout).to.equal('Buildpacks cleared. Next release on ⬢ example will detect buildpacks normally.\n')
  })

  it('prints the exact buildpack warning returned by SDK', async function () {
    const warning = 'BUILDPACK_URL'
    const clearStub = stub().resolves({configVarWarning: warning})
    sdkMock = mockSDKPlatform({buildpack: {clear: clearStub}})

    const {stderr, stdout} = await runCommand(Clear, ['-a', 'example'])

    expect(stdout).to.equal('Buildpacks cleared.\n')
    expect(unwrap(stderr)).to.equal('Warning: The BUILDPACK_URL config var is still set and will be used for the next release\n')
  })

  it('prints language pack warning when returned', async function () {
    const warning = 'LANGUAGE_PACK_URL'
    const clearStub = stub().resolves({configVarWarning: warning})
    sdkMock = mockSDKPlatform({buildpack: {clear: clearStub}})

    const {stderr, stdout} = await runCommand(Clear, ['-a', 'example'])

    expect(stdout).to.equal('Buildpacks cleared.\n')
    expect(unwrap(stderr)).to.equal('Warning: The LANGUAGE_PACK_URL config var is still set and will be used for the next release\n')
  })

  it('returns SDK data, logs empty JSON, and skips config-var checks in JSON mode', async function () {
    const sdkResult = {configVarWarning: 'BUILDPACK_URL'}
    const clearStub = stub().resolves(sdkResult)
    sdkMock = mockSDKPlatform({buildpack: {clear: clearStub}})

    const {result, stderr, stdout} = await runCommand(Clear, ['-a', 'example', '--json'])

    expect(clearStub.calledOnceWith('example', {checkConfigVars: false})).to.be.true
    expect(result).to.deep.equal({configVarWarning: 'BUILDPACK_URL'})
    expect(JSON.parse(stdout)).to.deep.equal([])
    expect(stderr).to.equal('')
  })
})
