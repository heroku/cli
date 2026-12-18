import type {OauthAuthorization} from '@heroku/types/3.sdk'

import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Authorizations from '../../../../src/commands/authorizations/index.js'
import {authorizationList} from '../../../fixtures/authorizations/fixtures.js'
import {expectJsonSnapshot} from '../../../helpers/json-snapshot.js'
import removeAllWhitespace from '../../../helpers/utils/remove-whitespaces.js'

type FakePlatform = {
  oauthAuthorization: {list: sinon.SinonStub; teamList: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    oauthAuthorization: {list: sinon.stub(), teamList: sinon.stub()},
  }
}

describe('authorizations', function () {
  let clock: sinon.SinonFakeTimers
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
    clock = sinon.useFakeTimers({now: new Date('2026-01-01T00:00:00Z'), toFake: ['Date']})
  })

  afterEach(function () {
    clock.restore()
    sinon.restore()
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
    fakePlatform.oauthAuthorization.list.resolves([exampleAuthorization1, exampleAuthorization2])

    const {stdout} = await runCommand(Authorizations, [])

    const actual = removeAllWhitespace(stdout)
    const expected = removeAllWhitespace(`
      awesome       f6e8d969-129f-42d2-854b-c2eca9d5a42e app,user
      b description aBcD1234-129f-42d2-854b-dEf123abc123 global`)
    expect(actual).to.include(expected)
  })

  it('shows when each authorization expires, leaving it blank for ones with no expiry', async function () {
    fakePlatform.oauthAuthorization.list.resolves([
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

  it('sorts numbers in descriptions in natural order', async function () {
    fakePlatform.oauthAuthorization.list.resolves([
      {...exampleAuthorization1, description: 'token 10'},
      {...exampleAuthorization2, description: 'token 9'},
    ])

    const {stdout} = await runCommand(Authorizations, [])

    expect(stdout.indexOf('token 9')).to.be.greaterThan(-1)
    expect(stdout.indexOf('token 9')).to.be.lessThan(stdout.indexOf('token 10'))
  })

  context('without authorizations', function () {
    it('shows no authorizations message', async function () {
      fakePlatform.oauthAuthorization.list.resolves([])

      const {stdout} = await runCommand(Authorizations, [])

      expect(stdout).to.equal('No OAuth authorizations.\n')
    })
  })

  context('with team flag', function () {
    it('lists the named team\'s authorizations alphabetically by description', async function () {
      fakePlatform.oauthAuthorization.teamList.resolves([exampleAuthorization1, exampleAuthorization2])

      const {stdout} = await runCommand(Authorizations, ['--team', 'my-team'])

      const actual = removeAllWhitespace(stdout)
      const expected = removeAllWhitespace(`
        awesome       f6e8d969-129f-42d2-854b-c2eca9d5a42e app,user
        b description aBcD1234-129f-42d2-854b-dEf123abc123 global`)
      expect(actual).to.include(expected)
      expect(fakePlatform.oauthAuthorization.teamList.calledOnceWithExactly('my-team')).to.equal(true)
    })

    it('shows no authorizations message for a team with none', async function () {
      fakePlatform.oauthAuthorization.teamList.resolves([])

      const {stdout} = await runCommand(Authorizations, ['--team', 'my-team'])

      expect(stdout).to.equal('No OAuth authorizations.\n')
    })
  })

  describe('--json', function () {
    it('returns the SDK authorization list in API order', async function () {
      fakePlatform.oauthAuthorization.list.resolves(authorizationList)

      const {json} = await expectJsonSnapshot<OauthAuthorization[]>(this, Authorizations)

      expect(json.map(a => a.description)).to.deep.equal(['b description', 'awesome'])
    })

    it('returns the team\'s authorization list in API order', async function () {
      fakePlatform.oauthAuthorization.teamList.resolves(authorizationList)

      const {json} = await expectJsonSnapshot<OauthAuthorization[]>(this, Authorizations, ['--team', 'my-team'])

      expect(json.map(a => a.description)).to.deep.equal(['b description', 'awesome'])
      expect(fakePlatform.oauthAuthorization.teamList.alwaysCalledWithExactly('my-team')).to.equal(true)
    })

    it('returns an empty list without the empty-state message', async function () {
      fakePlatform.oauthAuthorization.list.resolves([])

      await expectJsonSnapshot<OauthAuthorization[]>(this, Authorizations)
    })
  })
})
