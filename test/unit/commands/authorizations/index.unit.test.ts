import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import {useFakeTimers} from 'sinon'

import Authorizations from '../../../../src/commands/authorizations/index.js'
import removeAllWhitespace from '../../../helpers/utils/remove-whitespaces.js'

describe('authorizations', function () {
  let api: nock.Scope
  let clock: ReturnType<typeof useFakeTimers>

  beforeEach(function () {
    api = nock('https://api.heroku.com')
    clock = useFakeTimers({now: new Date('2026-01-01T00:00:00Z'), toFake: ['Date']})
  })

  afterEach(function () {
    clock.restore()
    api.done()
    nock.cleanAll()
  })

  const exampleAuthorization1 = {
    description: 'b description',
    id: 'aBcD1234-129f-42d2-854b-dEf123abc123',
    scope: ['global'],
  }
  const exampleAuthorization2 = {
    description: 'awesome',
    id: 'f6e8d969-129f-42d2-854b-c2eca9d5a42e',
    scope: ['app', 'user'],
  }

  it('lists the authorizations alphabetically by description', async function () {
    api
      .get('/oauth/authorizations')
      .reply(200, [exampleAuthorization1, exampleAuthorization2])

    const {stdout} = await runCommand(Authorizations, [])

    const actual = removeAllWhitespace(stdout)
    const expected = removeAllWhitespace(`
      awesome       f6e8d969-129f-42d2-854b-c2eca9d5a42e app,user
      b description aBcD1234-129f-42d2-854b-dEf123abc123 global`)
    expect(actual).to.include(expected)
  })

  it('shows when each authorization expires, leaving it blank for ones with no expiry', async function () {
    api
      .get('/oauth/authorizations')
      .reply(200, [
        {...exampleAuthorization1, access_token: {expires_in: 604_800}},
        exampleAuthorization2,
        {
          access_token: {expires_in: -259_200},
          description: 'c expired',
          id: '0c1d2e3f-129f-42d2-854b-c2eca9d5a42e',
          scope: ['global'],
        },
        {
          access_token: {expires_in: null},
          description: 'a no expiry',
          id: '4a5b6c7d-129f-42d2-854b-c2eca9d5a42e',
          scope: ['global'],
        },
      ])

    const {stdout} = await runCommand(Authorizations, [])

    // Blank rows aren't last, so the whitespace-stripped match would catch text in their Expires cell.
    const actual = removeAllWhitespace(stdout)
    expect(actual).to.include(removeAllWhitespace('Description ID Scope Expires'))
    expect(actual).to.include(removeAllWhitespace(`
      a no expiry   4a5b6c7d-129f-42d2-854b-c2eca9d5a42e global
      awesome       f6e8d969-129f-42d2-854b-c2eca9d5a42e app,user
      b description aBcD1234-129f-42d2-854b-dEf123abc123 global   2026-01-08 00:00 UTC (in 7 days)
      c expired     0c1d2e3f-129f-42d2-854b-c2eca9d5a42e global   expired`))
  })

  context('with json flag', function () {
    it('lists the authorizations alphabetically as json', async function () {
      api
        .get('/oauth/authorizations')
        .reply(200, [exampleAuthorization1, exampleAuthorization2])

      const {stdout} = await runCommand(Authorizations, ['--json'])

      const authJSON = JSON.parse(stdout)
      expect(authJSON[0]).to.eql(exampleAuthorization2)
      expect(authJSON[1]).to.eql(exampleAuthorization1)
    })
  })

  context('without authorizations', function () {
    it('shows no authorizations message', async function () {
      api
        .get('/oauth/authorizations')
        .reply(200, [])

      const {stdout} = await runCommand(Authorizations, [])

      expect(stdout).to.equal('No OAuth authorizations.\n')
    })
  })

  context('with team flag', function () {
    it('lists the named team\'s authorizations alphabetically by description', async function () {
      api
        .matchHeader('accept', 'application/vnd.heroku+json; version=3.sdk')
        .get('/teams/my-team/oauth/authorizations')
        .reply(200, [exampleAuthorization1, exampleAuthorization2])

      const {stdout} = await runCommand(Authorizations, ['--team', 'my-team'])

      const actual = removeAllWhitespace(stdout)
      const expected = removeAllWhitespace(`
        awesome       f6e8d969-129f-42d2-854b-c2eca9d5a42e app,user
        b description aBcD1234-129f-42d2-854b-dEf123abc123 global`)
      expect(actual).to.include(expected)
    })

    it('lists the named team\'s authorizations as json', async function () {
      api
        .matchHeader('accept', 'application/vnd.heroku+json; version=3.sdk')
        .get('/teams/my-team/oauth/authorizations')
        .reply(200, [exampleAuthorization1, exampleAuthorization2])

      const {stdout} = await runCommand(Authorizations, ['--team', 'my-team', '--json'])

      const authJSON = JSON.parse(stdout)
      expect(authJSON[0]).to.eql(exampleAuthorization2)
      expect(authJSON[1]).to.eql(exampleAuthorization1)
    })

    it('shows no authorizations message for a team with none', async function () {
      api
        .matchHeader('accept', 'application/vnd.heroku+json; version=3.sdk')
        .get('/teams/my-team/oauth/authorizations')
        .reply(200, [])

      const {stdout} = await runCommand(Authorizations, ['--team', 'my-team'])

      expect(stdout).to.equal('No OAuth authorizations.\n')
    })
  })
})
