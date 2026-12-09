import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import {type SinonStub, stub} from 'sinon'

import BuildpacksAdd from '../../../../src/commands/buildpacks/add.js'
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

    expect(error?.message).to.equal('Buildpack at index 1 has no usable URL.')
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
})
