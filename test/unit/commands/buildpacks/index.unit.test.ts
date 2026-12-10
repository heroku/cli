import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import {stub} from 'sinon'
import tsheredoc from 'tsheredoc'

import Buildpacks from '../../../../src/commands/buildpacks/index.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'

const heredoc = tsheredoc

const cedarApp = {generation: 'cedar', name: 'example'}
const firApp = {generation: 'fir', name: 'example'}

describe('buildpacks', function () {
  let sdkMock: MockSDK

  afterEach(function () {
    sdkMock?.restore()
  })

  it('lists classic buildpacks and looks up app exactly once', async function () {
    const buildpacks = [{buildpack: {url: 'https://github.com/heroku/heroku-buildpack-ruby'}, ordinal: 0}]
    const appInfoStub = stub().resolves(cedarApp)
    const listStub = stub().resolves(buildpacks)
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {result, stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example'])

    expect(appInfoStub.calledOnceWith('example')).to.be.true
    expect(listStub.calledOnceWith('example', {generation: 'cedar'})).to.be.true
    expect(stderr).to.equal('')
    expect(stdout).to.equal(heredoc(`
      === ⬢ example Classic Buildpack (from the Heroku Buildpack Registry)

      https://github.com/heroku/heroku-buildpack-ruby
    `))
    expect(result).to.equal(buildpacks)
  })

  it('displays registry buildpack names for multiple classic installations', async function () {
    const buildpacks = [
      {buildpack: {url: 'https://buildpack-registry.s3.amazonaws.com/buildpacks/heroku/java.tgz'}, ordinal: 0},
      {buildpack: {url: 'https://buildpack-registry.s3.amazonaws.com/buildpacks/rust-lang/rust.tgz'}, ordinal: 1},
    ]
    sdkMock = mockSDKPlatform({
      app: {info: stub().resolves(cedarApp)},
      buildpack: {list: stub().resolves(buildpacks)},
    })

    const {stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example'])

    expect(stderr).to.equal('')
    expect(stdout).to.equal(heredoc(`
      === ⬢ example Classic Buildpacks (from the Heroku Buildpack Registry)

      1. heroku/java
      2. rust-lang/rust
    `))
  })

  it('does not map legacy Codon S3 URLs to buildpack names', async function () {
    const buildpacks = [{buildpack: {url: 'https://codon-buildpacks.s3.amazonaws.com/buildpacks/heroku/ruby.tgz'}, ordinal: 0}]
    sdkMock = mockSDKPlatform({
      app: {info: stub().resolves(cedarApp)},
      buildpack: {list: stub().resolves(buildpacks)},
    })

    const {stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example'])

    expect(stderr).to.equal('')
    expect(stdout).to.equal(heredoc(`
      === ⬢ example Classic Buildpack (from the Heroku Buildpack Registry)

      https://codon-buildpacks.s3.amazonaws.com/buildpacks/heroku/ruby.tgz
    `))
  })

  it('maps fir generation and preserves SDK display', async function () {
    const buildpacks = [{buildpack: {name: 'heroku/ruby', url: 'heroku/ruby'}, ordinal: 0}]
    const appInfoStub = stub().resolves(firApp)
    const listStub = stub().resolves(buildpacks)
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example'])

    expect(appInfoStub.calledOnce).to.be.true
    expect(listStub.calledOnceWith('example', {generation: 'fir'})).to.be.true
    expect(stderr).to.equal('')
    expect(stdout).to.equal(heredoc(`
      === ⬢ example Cloud Native Buildpack (from the latest release's OCI image)

      heroku/ruby
    `))
  })

  it('shows the Fir header with no buildpacks when the app has no releases', async function () {
    const appInfoStub = stub().resolves(firApp)
    const listStub = stub().resolves([])
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example'])

    expect(listStub.calledOnceWith('example', {generation: 'fir'})).to.be.true
    expect(stderr).to.equal('')
    expect(stdout).to.equal('⬢ example has no Buildpacks.\n')
  })

  it('index --json keeps a name-only record shape: name kept, no invented url, ordinal kept', async function () {
    const buildpacks = [{buildpack: {name: 'hone/test'}, ordinal: 0}]
    const appInfoStub = stub().resolves({generation: 'cedar'})
    const listStub = stub().resolves(buildpacks)
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example', '--json'])

    expect(stderr).to.equal('')
    const [record] = JSON.parse(stdout)
    expect(record.buildpack.name).to.equal('hone/test')
    expect(record.buildpack).to.not.have.property('url')
    expect(record.ordinal).to.equal(0)
  })

  it('keeps buildpack before ordinal in JSON output', async function () {
    const buildpacks = [{buildpack: {name: 'heroku/ruby', url: 'urn:buildpack:heroku/ruby'}, ordinal: 0}]
    const appInfoStub = stub().resolves({generation: 'cedar'})
    const listStub = stub().resolves(buildpacks)
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {stdout} = await runCommand(Buildpacks, ['-a', 'example', '--json'])

    const keys = Object.keys(JSON.parse(stdout)[0])
    expect(keys).to.deep.equal(['buildpack', 'ordinal'])
    expect(stdout.indexOf('"buildpack"')).to.be.lessThan(stdout.indexOf('"ordinal"'))
  })

  it('uses classic generation for unrecognized app generation', async function () {
    const appInfoStub = stub().resolves({generation: 'unknown'})
    const listStub = stub().resolves([])
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {stdout} = await runCommand(Buildpacks, ['-a', 'example'])

    expect(listStub.calledOnceWith('example', {generation: 'cedar'})).to.be.true
    expect(stdout).to.equal('⬢ example has no Buildpacks.\n')
  })

  it('preserves optional SDK fields in JSON without filtering', async function () {
    const buildpacks = [
      {buildpack: {name: 'named/buildpack'}, ordinal: 0},
      {buildpack: {}, ordinal: 1},
    ]
    const appInfoStub = stub().resolves(cedarApp)
    const listStub = stub().resolves(buildpacks)
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {result, stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example', '--json'])

    expect(result).to.equal(buildpacks)
    expect(stderr).to.equal('')
    expect(JSON.parse(stdout)).to.deep.equal(buildpacks)
    expect(JSON.parse(stdout)[1].buildpack).to.deep.equal({})
  })

  it('renders optional buildpack names when URL is absent', async function () {
    const buildpacks = [{buildpack: {name: 'heroku/ruby'}, ordinal: 0}]
    const appInfoStub = stub().resolves(cedarApp)
    const listStub = stub().resolves(buildpacks)
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {stdout} = await runCommand(Buildpacks, ['-a', 'example'])

    expect(stdout).to.include('heroku/ruby')
  })

  it('returns an empty SDK list as empty JSON', async function () {
    const appInfoStub = stub().resolves(cedarApp)
    const listStub = stub().resolves([])
    sdkMock = mockSDKPlatform({app: {info: appInfoStub}, buildpack: {list: listStub}})

    const {stderr, stdout} = await runCommand(Buildpacks, ['-a', 'example', '--json'])

    expect(stderr).to.equal('')
    expect(JSON.parse(stdout)).to.deep.equal([])
  })
})
