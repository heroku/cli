import {runCommand} from '@heroku-cli/test-utils'
import {BuildpackRegistry} from '@heroku/buildpack-registry'
import {expect} from 'chai'
import {type SinonStub, stub} from 'sinon'

import BuildpacksAdd from '../../../../src/commands/buildpacks/add.js'
import BuildpacksRemove from '../../../../src/commands/buildpacks/remove.js'
import BuildpacksSet from '../../../../src/commands/buildpacks/set.js'

type FetchInit = Parameters<typeof fetch>[1]
type Req = {body: string; method: string; url: string}

async function toReq(input: unknown, init?: FetchInit): Promise<Req> {
  const request = input instanceof Request ? input : new Request(input as string, init)
  return {
    body: request.method === 'GET' ? '' : await request.clone().text(),
    method: request.method,
    url: new URL(request.url).pathname,
  }
}

// Exercises the real SDK (buildpackExtensions registered) with only globalThis.fetch faked,
// so the SDK's pre-PUT validation in updateInstallations actually runs.
describe('buildpacks with a malformed retained installation (real SDK, fake fetch)', function () {
  let fetchStub: SinonStub
  let requests: Req[]

  function respond(handlers: Record<string, () => Response>) {
    fetchStub = stub(globalThis, 'fetch').callsFake(async (input: unknown, init?: FetchInit) => {
      const req = await toReq(input, init)
      requests.push(req)
      const handler = handlers[`${req.method} ${req.url}`]
      if (!handler) throw new Error(`Unexpected request: ${req.method} ${req.url}`)
      return handler()
    })
  }

  beforeEach(function () {
    requests = []
  })

  const app = {generation: {name: 'cedar'}, name: 'example-app'}
  const putBody = () => JSON.parse(requests.find(r => r.method === 'PUT')!.body)

  afterEach(function () {
    fetchStub?.restore()
  })

  it('rejects add before the PUT when a retained installation has no usable URL', async function () {
    respond({
      'GET /apps/example-app': () => Response.json({generation: {name: 'cedar'}, name: 'example-app'}),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: 'https://example.com/good.tgz'}, ordinal: 0},
        {buildpack: {name: 'broken'}, ordinal: 1},
      ]),
    })

    const {error} = await runCommand(BuildpacksAdd, ['https://example.com/new.tgz', '-a', 'example-app'])

    expect(error?.message).to.equal('Buildpack at position 2 has no usable URL. Replace or remove it, then try again.')
    expect(requests.some(r => r.method === 'PUT')).to.be.false
  })

  it('set replaces the malformed installation and sends a clean PUT', async function () {
    respond({
      'GET /apps/example-app': () => Response.json({generation: {name: 'cedar'}, name: 'example-app'}),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'broken'}, ordinal: 0},
      ]),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: 'https://example.com/repaired.tgz'}, ordinal: 0},
      ]),
    })

    const {error} = await runCommand(BuildpacksSet, ['https://example.com/repaired.tgz', '-a', 'example-app'])

    expect(error).to.be.undefined
    const put = requests.find(r => r.method === 'PUT')
    expect(put).to.exist
    expect(JSON.parse(put!.body)).to.deep.equal({updates: [{buildpack: 'https://example.com/repaired.tgz'}]})
  })

  it('add -i 3 into a gapped list (ordinals 0, 2) inserts at array position 1', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: 'https://example.com/a.tgz'}, ordinal: 0},
        {buildpack: {url: 'https://example.com/c.tgz'}, ordinal: 2},
      ]),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })

    const {error} = await runCommand(BuildpacksAdd, ['https://example.com/new.tgz', '-i', '3', '-a', 'example-app'])

    expect(error).to.be.undefined
    expect(putBody()).to.deep.equal({
      updates: [
        {buildpack: 'https://example.com/a.tgz'},
        {buildpack: 'https://example.com/new.tgz'},
        {buildpack: 'https://example.com/c.tgz'},
      ],
    })
  })

  it('set -i 3 on a gapped list replaces array position 1 only', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: 'https://example.com/a.tgz'}, ordinal: 0},
        {buildpack: {url: 'https://example.com/c.tgz'}, ordinal: 2},
        {buildpack: {url: 'https://example.com/d.tgz'}, ordinal: 3},
      ]),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })

    const {error} = await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-i', '3', '-a', 'example-app'])

    expect(error).to.be.undefined
    expect(putBody()).to.deep.equal({
      updates: [
        {buildpack: 'https://example.com/a.tgz'},
        {buildpack: 'https://example.com/new.tgz'},
        {buildpack: 'https://example.com/d.tgz'},
      ],
    })
  })

  it('remove -i 3 on a gapped list drops array position 1 and keeps the rest in order', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: 'https://example.com/a.tgz'}, ordinal: 0},
        {buildpack: {url: 'https://example.com/c.tgz'}, ordinal: 2},
        {buildpack: {url: 'https://example.com/d.tgz'}, ordinal: 3},
      ]),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })

    const {error} = await runCommand(BuildpacksRemove, ['-i', '3', '-a', 'example-app'])

    expect(error).to.be.undefined
    expect(putBody()).to.deep.equal({
      updates: [
        {buildpack: 'https://example.com/a.tgz'},
        {buildpack: 'https://example.com/d.tgz'},
      ],
    })
  })

  it('add of a slug whose registry blob is already installed reports already set and sends no PUT', async function () {
    const blob = 'https://buildpack-registry.s3.amazonaws.com/buildpacks/hone/test.tgz'
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({
      json: async () => ({blob_url: blob, name: 'test', namespace: 'hone'}),
      ok: true,
      status: 200,
    } as unknown as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: blob}, ordinal: 0},
      ]),
    })

    try {
      const {error} = await runCommand(BuildpacksAdd, ['hone/test', '-a', 'example-app'])

      expect(error?.message).to.equal('The buildpack hone/test is already set on your app.')
      expect(requests.some(r => r.method === 'PUT')).to.be.false
    } finally {
      registryStub.restore()
    }
  })

  it('remove of a slug whose registry blob is installed removes it (CLI registry match)', async function () {
    const blob = 'https://buildpack-registry.s3.amazonaws.com/buildpacks/hone/test.tgz'
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({
      json: async () => ({blob_url: blob, name: 'test', namespace: 'hone'}),
      ok: true,
      status: 200,
    } as unknown as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: blob}, ordinal: 0},
      ]),
      'GET /apps/example-app/config-vars': () => Response.json({}),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })
    try {
      const {error} = await runCommand(BuildpacksRemove, ['hone/test', '-a', 'example-app'])

      expect(error).to.be.undefined
      expect(putBody()).to.deep.equal({updates: []})
    } finally {
      registryStub.restore()
    }
  })

  it('remove by name removes a name-only installed buildpack (matches add/set display)', async function () {
    const registryStub = stub(BuildpackRegistry.prototype, 'buildpackExists').callsFake(async () => ({
      status: 404,
    } as unknown as Awaited<ReturnType<BuildpackRegistry['buildpackExists']>>))
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'heroku/ruby'}, ordinal: 0},
      ]),
      'GET /apps/example-app/config-vars': () => Response.json({}),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })

    try {
      const {error} = await runCommand(BuildpacksRemove, ['heroku/ruby', '-a', 'example-app'])

      expect(error).to.be.undefined
      expect(putBody()).to.deep.equal({updates: []})
    } finally {
      registryStub.restore()
    }
  })

  it('add -i 1 before a broken record reports the broken record at its pre-change position 1', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'broken'}, ordinal: 0},
        {buildpack: {url: 'https://example.com/good.tgz'}, ordinal: 1},
      ]),
    })

    const {error} = await runCommand(BuildpacksAdd, ['https://example.com/new.tgz', '-i', '1', '-a', 'example-app'])

    expect(error?.message).to.equal('Buildpack at position 1 has no usable URL. Replace or remove it, then try again.')
    expect(requests.some(r => r.method === 'PUT')).to.be.false
  })

  it('remove -i 2 keeps a broken record at position 1 and reports it at position 1', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'broken'}, ordinal: 0},
        {buildpack: {url: 'https://example.com/good.tgz'}, ordinal: 1},
        {buildpack: {url: 'https://example.com/other.tgz'}, ordinal: 2},
      ]),
    })

    const {error} = await runCommand(BuildpacksRemove, ['-i', '2', '-a', 'example-app'])

    expect(error?.message).to.equal('Buildpack at position 1 has no usable URL. Replace or remove it, then try again.')
    expect(requests.some(r => r.method === 'PUT')).to.be.false
  })

  it('set -i 1 replaces a broken record at position 1, so the set succeeds', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'broken'}, ordinal: 0},
        {buildpack: {url: 'https://example.com/good.tgz'}, ordinal: 1},
      ]),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })

    const {error} = await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-i', '1', '-a', 'example-app'])

    expect(error).to.be.undefined
    expect(putBody()).to.deep.equal({
      updates: [
        {buildpack: 'https://example.com/new.tgz'},
        {buildpack: 'https://example.com/good.tgz'},
      ],
    })
  })

  it('set -i 1 on two broken records skips the replaced slot and reports the other at position 2', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'broken'}, ordinal: 0},
        {buildpack: {name: 'broken2'}, ordinal: 1},
      ]),
    })

    const {error} = await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-i', '1', '-a', 'example-app'])

    expect(error?.message).to.equal('Buildpack at position 2 has no usable URL. Replace or remove it, then try again.')
    expect(requests.some(r => r.method === 'PUT')).to.be.false
  })

  it('remove -i 1 on two broken records reports the remaining broken record at position 2', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'broken'}, ordinal: 0},
        {buildpack: {name: 'broken2'}, ordinal: 1},
      ]),
    })

    const {error} = await runCommand(BuildpacksRemove, ['-i', '1', '-a', 'example-app'])

    expect(error?.message).to.equal('Buildpack at position 2 has no usable URL. Replace or remove it, then try again.')
    expect(requests.some(r => r.method === 'PUT')).to.be.false
  })

  it('set -i 5 beyond length + 1 appends at the end, not an error (SDK clamps to length)', async function () {
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {url: 'https://example.com/a.tgz'}, ordinal: 0},
        {buildpack: {url: 'https://example.com/b.tgz'}, ordinal: 1},
      ]),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })

    const {error} = await runCommand(BuildpacksSet, ['https://example.com/new.tgz', '-i', '5', '-a', 'example-app'])

    expect(error).to.be.undefined
    expect(JSON.parse(requests.find(r => r.method === 'PUT')!.body)).to.deep.equal({
      updates: [
        {buildpack: 'https://example.com/a.tgz'},
        {buildpack: 'https://example.com/b.tgz'},
        {buildpack: 'https://example.com/new.tgz'},
      ],
    })
  })

  it('remove of the only malformed installation repairs the list: PUT sends [] and no error', async function () {
    // Plan D5: removing the malformed record leaves no retained malformed record, so the PUT goes out.
    respond({
      'GET /apps/example-app': () => Response.json(app),
      'GET /apps/example-app/buildpack-installations': () => Response.json([
        {buildpack: {name: 'broken'}, ordinal: 0},
      ]),
      'GET /apps/example-app/config-vars': () => Response.json({}),
      'PUT /apps/example-app/buildpack-installations': () => Response.json([]),
    })

    const {error} = await runCommand(BuildpacksRemove, ['-i', '1', '-a', 'example-app'])

    expect(error).to.be.undefined
    expect(putBody()).to.deep.equal({updates: []})
  })
})
