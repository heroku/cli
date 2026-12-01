import {expectOutput, runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import {stub} from 'sinon'

import Cmd from '../../../../src/commands/addons/rename.js'
import * as fixtures from '../../../fixtures/addons/fixtures.js'
import * as sdkFixtures from '../../../fixtures/addons/sdk-fixtures.js'
import {expectJsonSnapshot} from '../../../helpers/json-snapshot.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'

describe('addons:rename', function () {
  let sdkMock: MockSDK

  afterEach(function () {
    sdkMock.restore()
  })

  context('when the add-on exists', function () {
    it('renames the add-on', async function () {
      const redis = fixtures.addons['www-redis']!
      const redis_name = redis.name!
      const infoStub = stub().resolves(redis)
      const updateStub = stub().resolves({...redis, name: 'cache-redis'})
      const fakePlatform = {
        addOn: {info: infoStub, update: updateStub},
      }
      sdkMock = mockSDKPlatform(fakePlatform)

      const {stdout} = await runCommand(Cmd, [redis_name, 'cache-redis'])
      expect(infoStub.calledOnceWith(redis_name)).to.be.true
      expect(updateStub.calledOnceWith(redis.app?.id, redis.id, {name: 'cache-redis', plan: redis.plan!.name})).to.be.true
      expectOutput(stdout, `${redis_name} successfully renamed to cache-redis.`)
    })
  })
  context('when the add-on does not exist', function () {
    it('displays an appropriate error', async function () {
      const infoStub = stub().rejects(new Error("Couldn't find that add-on."))
      const fakePlatform = {
        addOn: {info: infoStub, update: stub()},
      }
      sdkMock = mockSDKPlatform(fakePlatform)

      const {error} = await runCommand(Cmd, ['not-an-addon', 'cache-redis'])
      expect(error?.message).to.contain("Couldn't find that add-on.")
    })
  })

  describe('--json', function () {
    it('returns the renamed add-on', async function () {
      const updateStub = stub().resolves({...sdkFixtures.addon, name: 'primary-db'})
      sdkMock = mockSDKPlatform({addOn: {info: stub().resolves(sdkFixtures.addon), update: updateStub}})

      await expectJsonSnapshot(this, Cmd, ['postgresql-curved-12345', 'primary-db'])
      expect(updateStub.alwaysCalledWith(sdkFixtures.addon.app.id, sdkFixtures.addon.id, {
        name: 'primary-db', plan: 'heroku-postgresql:essential-0',
      })).to.be.true
    })
  })
})
