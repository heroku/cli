import type {APIClient} from '@heroku-cli/command'
import type * as Heroku from '@heroku-cli/schema'
import type {HerokuSDK} from '@heroku/sdk'
import type {AppWithPipelineCoupling} from '@heroku/sdk/resources/platform/pipeline/coupling'
import type * as sinon from 'sinon'

import * as color from '@heroku/heroku-cli-util/color'
import {expect} from 'chai'
import {stub} from 'sinon'

import {getOwner} from '../../../../src/lib/pipelines/ownership.js'

describe('pipelines ownership', function () {
  let heroku: APIClient
  let info: sinon.SinonStub
  let platform: HerokuSDK['platform']
  const pipeline = {owner: {id: 'owner-id', type: 'team'}} as Heroku.Pipeline

  beforeEach(function () {
    heroku = {get: stub().resolves({body: {name: 'legacy-team'}})} as unknown as APIClient
    info = stub().resolves({name: 'sdk-team'})
    platform = {team: {info}} as unknown as HerokuSDK['platform']
  })

  it('uses injected team info and preserves the team label and color', async function () {
    expect(await getOwner(heroku, [], pipeline, platform)).to.equal(`${color.team('sdk-team')} (team)`)
    expect(info.calledOnceWithExactly('owner-id')).to.equal(true)
    expect((heroku.get as sinon.SinonStub).called).to.equal(false)
  })

  it('passes injected team lookup errors through unchanged', async function () {
    const error = new Error('unauthorized')
    info.rejects(error)
    await expect(getOwner(heroku, [], pipeline, platform)).to.be.rejectedWith(error)
  })

  it('preserves the legacy team request and response body shape', async function () {
    expect(await getOwner(heroku, [], pipeline)).to.equal(`${color.team('legacy-team')} (team)`)
    expect((heroku.get as sinon.SinonStub).calledOnceWithExactly('/teams/owner-id')).to.equal(true)
  })

  it('renders the matching app owner email without a team lookup', async function () {
    const apps = [{owner: {email: 'owner@example.com', id: 'owner-id'}}] as AppWithPipelineCoupling[]
    expect(await getOwner(heroku, apps, {owner: {id: 'owner-id', type: 'user'}}, platform)).to.equal(color.user('owner@example.com'))
    expect(info.called).to.equal(false)
    expect((heroku.get as sinon.SinonStub).called).to.equal(false)
  })

  it('preserves the UUID fallback when no app belongs to the user owner', async function () {
    expect(await getOwner(heroku, [], {owner: {id: 'owner-id', type: 'user'}})).to.equal(color.user('owner-id'))
  })
})
