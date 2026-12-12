import * as Heroku from '@heroku-cli/schema'
import {expectOutput, runCommand} from '@heroku-cli/test-utils'
import ansis from 'ansis'
import {expect} from 'chai'
import nock from 'nock'
import tsheredoc from 'tsheredoc'

import Cmd from '../../../../../src/commands/pg/links/index.js'
import * as fixtures from '../../../../fixtures/addons/fixtures.js'

const heredoc = tsheredoc

describe('pg:links', function () {
  let api: nock.Scope
  let dataApi: nock.Scope
  let addon: Heroku.AddOn
  const appName = 'myapp'
  const redisLink = {
    created_at: '100',
    name: 'redis-link-1',
    remote: {
      attachment_name: 'REDIS',
      name: 'redis-001',
    },
  }

  beforeEach(function () {
    api = nock('https://api.heroku.com')
    dataApi = nock('https://api.data.heroku.com')
    addon = {
      ...fixtures.addons['www-db'],
      plan: fixtures.plans['heroku-postgresql:standard-2'],
    }
  })

  afterEach(function () {
    nock.cleanAll()
    api.done()
    dataApi.done()
  })

  it('shows links', async function () {
    api
      .get(`/apps/${appName}/addon-attachments`)
      .reply(200, [{addon}])
    dataApi
      .get(`/client/v11/databases/${addon.id}/links`)
      .reply(200, [redisLink])

    const {stdout} = await runCommand(Cmd, [
      '--app',
      appName,
    ])
    expectOutput(stdout, heredoc(`
      === ⛁ ${addon.name}

       * redis-link-1
      created_at: 100
      remote:     REDIS (⛁ redis-001)
    `))
  })

  it('shows links when args are present', async function () {
    api
      .post('/actions/addon-attachments/resolve')
      .reply(200, [{addon}])
    dataApi
      .get(`/client/v11/databases/${addon.id}/links`)
      .reply(200, [redisLink])

    const {stdout} = await runCommand(Cmd, [
      '--app',
      'myapp',
      'test-database',
    ])
    expectOutput(stdout, heredoc(`
      === ⛁ ${addon.name}

       * redis-link-1
      created_at: 100
      remote:     REDIS (⛁ redis-001)
    `))
  })

  it('shows links for an Essential-tier database', async function () {
    const essentialAddon = {
      ...addon,
      plan: {...addon.plan, name: 'heroku-postgresql:essential-0'},
    }
    api
      .post('/actions/addon-attachments/resolve')
      .reply(200, [{addon: essentialAddon}])
    dataApi
      .get(`/client/v11/databases/${addon.id}/links`)
      .reply(200, [])

    const {stdout} = await runCommand(Cmd, [
      '--app',
      appName,
      'test-database',
    ])
    expectOutput(stdout, heredoc(`
      === ⛁ ${addon.name}

      No data sources are linked into this database
    `))
  })

  it('redirects to data:pg:links when the database arg resolves to an Advanced-tier database', async function () {
    const advancedAddon = {
      ...addon,
      plan: {...addon.plan, name: 'heroku-postgresql:advanced'},
    }
    api
      .post('/actions/addon-attachments/resolve')
      .reply(200, [{addon: advancedAddon}])

    const {error} = await runCommand(Cmd, [
      '--app',
      appName,
      'test-database',
    ])
    expect(ansis.strip((error as Error).message)).to.equal(heredoc(`
      pg:links isn't available for Advanced-tier databases.
      Use heroku data:pg:links ${addon.name} -a ${appName} instead.
    `).trim())
  })
})
