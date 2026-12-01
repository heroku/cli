/* eslint-disable max-nested-callbacks */
import * as Heroku from '@heroku-cli/schema'
import {expectOutput, runCommand} from '@heroku-cli/test-utils'
import {hux} from '@heroku/heroku-cli-util'
import {expect} from 'chai'
import {stub} from 'sinon'

import Cmd, {type AddonsDocument} from '../../../../src/commands/addons/index.js'
import * as fixtures from '../../../fixtures/addons/fixtures.js'
import * as sdkFixtures from '../../../fixtures/addons/sdk-fixtures.js'
import {expectJsonSnapshot} from '../../../helpers/json-snapshot.js'
import {type MockSDK, mockSDKPlatform} from '../../../helpers/mock-sdk.js'
import removeAllWhitespace from '../../../helpers/utils/remove-whitespaces.js'

describe('addons', function () {
  let sdkMock: MockSDK

  afterEach(function () {
    sdkMock?.restore()
  })

  describe('--all', function () {
    let addons: Heroku.AddOn[]

    beforeEach(function () {
      addons = [
        fixtures.addons['www-db'], fixtures.addons['www-redis'], fixtures.addons['api-redis'],
      ]
    })

    context('with add-ons', function () {
      it('prints add-ons in a table', async function () {
        const listStub = stub().resolves(addons)
        const fakePlatform = {
          addOn: {list: listStub, listByApp: stub()},
          addOnAttachment: {list: stub(), listByApp: stub()},
          withHeaders: stub().returns({addOn: {listByApp: stub()}}),
        }
        sdkMock = mockSDKPlatform(fakePlatform)

        const {stdout} = await runCommand(Cmd, [])
        const actual = removeAllWhitespace(stdout)
        const expectedHeader = removeAllWhitespace(`
          Owning App   Add-on    Plan                   Price        Max Price State`)
        const expected = removeAllWhitespace(`
          ⬢ acme-inc-api api-redis heroku-redis:premium-2 ~$0.083/hour $60/month created
          ⬢ acme-inc-www www-db    heroku-postgresql:mini ~$0.007/hour $5/month  created
          ⬢ acme-inc-www www-redis heroku-redis:premium-2 ~$0.083/hour $60/month creating`)
        expect(actual).to.include(expectedHeader)
        expect(actual).to.include(expected)
      })
      it('orders by app, then by add-on name', async function () {
        const listStub = stub().resolves(addons)
        const fakePlatform = {
          addOn: {list: listStub, listByApp: stub()},
          addOnAttachment: {list: stub(), listByApp: stub()},
          withHeaders: stub().returns({addOn: {listByApp: stub()}}),
        }
        sdkMock = mockSDKPlatform(fakePlatform)

        const {stdout} = await runCommand(Cmd, [])
        expect(stdout.indexOf('acme-inc-api')).to.be.lt(stdout.indexOf('acme-inc-www'))
        expect(stdout.indexOf('www-db')).to.be.lt(stdout.indexOf('www-redis'))
      })
      it('passes no-wrap option through to table rendering', async function () {
        const listStub = stub().resolves(addons)
        const fakePlatform = {
          addOn: {list: listStub, listByApp: stub()},
          addOnAttachment: {list: stub(), listByApp: stub()},
          withHeaders: stub().returns({addOn: {listByApp: stub()}}),
        }
        sdkMock = mockSDKPlatform(fakePlatform)
        const tableStub = stub(hux, 'table').returns('')

        await runCommand(Cmd, ['--all', '--no-wrap'])

        const callArgs = tableStub.firstCall.args
        expect(callArgs[2]).to.include({maxWidth: 'none', overflow: 'truncate'})
        tableStub.restore()
      })
    })
    context('with a grandfathered add-on', function () {
      it('prints add-ons in a table with the grandfathered price', async function () {
        const addon = structuredClone({...fixtures.addons['dwh-db'], billed_price: {cents: 10_000}})
        const listStub = stub().resolves([addon])
        const fakePlatform = {
          addOn: {list: listStub, listByApp: stub()},
          addOnAttachment: {list: stub(), listByApp: stub()},
          withHeaders: stub().returns({addOn: {listByApp: stub()}}),
        }
        sdkMock = mockSDKPlatform(fakePlatform)

        const {stdout} = await runCommand(Cmd, [])
        const actual = removeAllWhitespace(stdout)
        const expectedHeader = removeAllWhitespace(`
          Owning App   Add-on    Plan                   Price        Max Price State`)
        const expected = removeAllWhitespace(`
          ⬢ acme-inc-dwh dwh-db heroku-postgresql:standard-2 ~$0.139/hour $100/month created`)
        expect(actual).to.include(expectedHeader)
        expect(actual).to.include(expected)
      })
    })
    context('with a contract add-on', function () {
      it('prints add-ons in a table with contract', async function () {
        const addon = structuredClone({...fixtures.addons['dwh-db'], billed_price: {cents: 0, contract: true}})
        const listStub = stub().resolves([addon])
        const fakePlatform = {
          addOn: {list: listStub, listByApp: stub()},
          addOnAttachment: {list: stub(), listByApp: stub()},
          withHeaders: stub().returns({addOn: {listByApp: stub()}}),
        }
        sdkMock = mockSDKPlatform(fakePlatform)

        const {stdout} = await runCommand(Cmd, [])
        const actual = removeAllWhitespace(stdout)
        const expectedHeader = removeAllWhitespace(`
          Owning App   Add-on Plan                         Price    Max Price State`)
        const expected = removeAllWhitespace(`
          ⬢ acme-inc-dwh dwh-db heroku-postgresql:standard-2 contract contract  created`)
        expect(actual).to.include(expectedHeader)
        expect(actual).to.include(expected)
      })
    })

    it('prints message when there are no add-ons', async function () {
      const listStub = stub().resolves([])
      const fakePlatform = {
        addOn: {list: listStub, listByApp: stub()},
        addOnAttachment: {list: stub(), listByApp: stub()},
        withHeaders: stub().returns({addOn: {listByApp: stub()}}),
      }
      sdkMock = mockSDKPlatform(fakePlatform)

      const {stdout} = await runCommand(Cmd, [])
      expectOutput(stdout, 'No add-ons.')
    })
  })

  describe('--app', function () {
    function setupMock(appName: string, addons: Heroku.AddOn[] = [], attachments: Heroku.AddOnAttachment[] = []) {
      const listByAppStub = stub().resolves(addons)
      const allAttachmentsStub = stub().resolves(attachments)
      const fakePlatform = {
        addOn: {list: stub(), listByApp: listByAppStub},
        addOnAttachment: {list: allAttachmentsStub, listByApp: stub()},
        withHeaders: stub().returns({addOn: {listByApp: listByAppStub}}),
      }
      sdkMock = mockSDKPlatform(fakePlatform)
    }

    async function run(app: string, cb: (result: {stderr: string, stdout: string}) => any) {
      const result = await runCommand(Cmd, [
        '--app',
        app,
      ])
      return cb(result)
    }

    it('prints message when there are no add-ons', function () {
      const appName = 'acme-inc-www'
      setupMock(appName)
      return run(appName, function ({stdout}) {
        expectOutput(stdout, 'No add-ons for app acme-inc-www.')
      })
    })
    context('with add-ons', function () {
      it('prints add-ons in a table with attachments', function () {
        setupMock('acme-inc-www', [
          fixtures.addons['www-db'], fixtures.addons['www-redis'],
        ], [
          fixtures.attachments['acme-inc-www::DATABASE'], fixtures.attachments['acme-inc-www::REDIS'],
        ])
        return run('acme-inc-www', function ({stdout}) {
          const actual = removeAllWhitespace(stdout)
          const expectedHeader = removeAllWhitespace(`
            Add-on    Plan                   Price        Max Price State`)
          expect(actual).to.include(expectedHeader)
          expect(actual).to.include(removeAllWhitespace('heroku-postgresql (www-db)'))
          expect(actual).to.include(removeAllWhitespace('mini      ~$0.007/hour $5/month  created'))
          expect(actual).to.include(removeAllWhitespace('as DATABASE'))
          expect(actual).to.include(removeAllWhitespace('heroku-redis (www-redis)'))
          expect(actual).to.include(removeAllWhitespace('premium-2 ~$0.083/hour $60/month creating'))
          expect(actual).to.include(removeAllWhitespace('as REDIS'))
        })
      })
      it('shows attachments to foreign apps for owned add-ons', function () {
        setupMock('acme-inc-www', [fixtures.addons['www-db']], [
          fixtures.attachments['acme-inc-www::DATABASE'], fixtures.attachments['acme-inc-dwh::WWW_DB'],
        ])
        return run('acme-inc-www', function ({stdout}) {
          const actual = removeAllWhitespace(stdout)
          const expectedHeader = removeAllWhitespace(`
            Add-on    Plan                   Price        Max Price State`)
          expect(actual).to.include(expectedHeader)
          expect(actual).to.include(removeAllWhitespace('heroku-postgresql (www-db)'))
          expect(actual).to.include(removeAllWhitespace('mini ~$0.007/hour $5/month  created'))
          expect(actual).to.include(removeAllWhitespace('as DATABASE'))
          expect(actual).to.include(removeAllWhitespace('as WWW_DB on ⬢ acme-inc-dwh app'))
          expect(actual).to.include(removeAllWhitespace('The table above shows add-ons and the attachments to the current app (⬢ acme-inc-www) or other apps.'))
        })
      })
      it('shows add-ons owned by foreign apps if attached to targeted app', function () {
        setupMock('acme-inc-dwh', [fixtures.addons['www-db']], [
          fixtures.attachments['acme-inc-www::DATABASE'], fixtures.attachments['acme-inc-dwh::WWW_DB'],
        ])
        return run('acme-inc-dwh', function ({stdout}) {
          const actual = removeAllWhitespace(stdout)
          const expectedHeader = removeAllWhitespace(`
            Add-on    Plan                   Price        Max Price State`)
          expect(actual).to.include(expectedHeader)
          expect(actual).to.include(removeAllWhitespace('heroku-postgresql (www-db)'))
          expect(actual).to.include(removeAllWhitespace('mini (billed to ⬢ acme-inc-www app) (billed to ⬢ acme-inc-www app) created'))
          expect(actual).to.include(removeAllWhitespace('as WWW_DB'))
          expect(actual).to.include(removeAllWhitespace('as DATABASE on ⬢ acme-inc-www app'))
          expect(actual).to.include(removeAllWhitespace('The table above shows add-ons and the attachments to the current app (⬢ acme-inc-dwh) or other apps.'))
        })
      })
      it("doesn't show attachments that are not related to the targeted app", function () {
        setupMock('acme-inc-dwh', [], [fixtures.attachments['acme-inc-www::DATABASE']])
        return run('acme-inc-dwh', function ({stdout}) {
          expectOutput(stdout, 'No add-ons for app acme-inc-dwh.')
        })
      })
      describe('attachment app info', function () {
        beforeEach(function () {
          setupMock('acme-inc-dwh', [fixtures.addons['www-db']], [
            fixtures.attachments['acme-inc-www::DATABASE'], fixtures.attachments['acme-inc-dwh::WWW_DB'],
          ])
        })

        it('omits attachment app for local attachments', function () {
          return run('acme-inc-dwh', function ({stdout}) {
            expect(stdout).to.match(/├─ as WWW_DB\s*$/m)
          })
        })

        it('includes app name for foreign attachments', function () {
          return run('acme-inc-dwh', function ({stdout}) {
            expect(stdout).to.match(/└─ as DATABASE on ⬢ acme-inc-www app\s*$/m)
          })
        })
      })
      describe('sorting', function () {
        context('add-ons', function () {
          it('sorts owned add-ons first, foreign add-ons second', function () {
            setupMock('acme-inc-dwh', [
              fixtures.addons['dwh-db'], fixtures.addons['www-db'],
            ], [
              fixtures.attachments['acme-inc-dwh::DATABASE'], fixtures.attachments['acme-inc-dwh::WWW_DB'],
            ])
            return run('acme-inc-dwh', function ({stdout}) {
              expect(stdout.indexOf('dwh-db')).to.be.lt(stdout.indexOf('www-db'))
            })
          })
          it('sorts add-ons of same ownership by service', function () {
            setupMock('acme-inc-www', [
              fixtures.addons['www-redis'], fixtures.addons['www-db'],
            ], [
              fixtures.attachments['acme-inc-www::REDIS'], fixtures.attachments['acme-inc-www::DATABASE'],
            ])
            return run('acme-inc-www', function ({stdout}) {
              expect(stdout.indexOf('heroku-postgresql')).to.be.lt(stdout.indexOf('heroku-redis'))
            })
          })
          it('sorts add-ons of same ownership and service by plan', function () {
            setupMock('acme-inc-dwh', [
              fixtures.addons['dwh-db'], fixtures.addons['dwh-test-db'],
            ], [
              fixtures.attachments['acme-inc-dwh::DATABASE'], fixtures.attachments['acme-inc-dwh::TEST'],
            ])
            return run('acme-inc-dwh', function ({stdout}) {
              expect(stdout.indexOf('mini')).to.be.lt(stdout.indexOf('standard-2'))
            })
          })
          it('sorts add-ons of same ownership and service and plan by name', function () {
            setupMock('acme-inc-dwh', [
              fixtures.addons['dwh-db-2'], fixtures.addons['dwh-db'],
            ], [
              fixtures.attachments['acme-inc-dwh::DATABASE'], fixtures.attachments['acme-inc-dwh::DATABASE_FOLLOWER'],
            ])
            return run('acme-inc-dwh', function ({stdout}) {
              expect(stdout.indexOf('(dwh-db)')).to.be.lt(stdout.indexOf('(dwh-db-2)'))
            })
          })
        })
        context('attachments', function () {
          it('sorts local attachments first', function () {
            setupMock('acme-inc-dwh', [
              fixtures.addons['www-db'],
            ], [
              fixtures.attachments['acme-inc-www::DATABASE'], fixtures.attachments['acme-inc-dwh::WWW_DB'],
            ])
            return run('acme-inc-dwh', function ({stdout}) {
              expect(stdout.indexOf('as WWW_DB')).to.be.lt(stdout.indexOf('as DATABASE on ⬢ acme-inc-www app'))
            })
          })
          it('sorts local attachments by name', function () {
            setupMock('acme-inc-www', [fixtures.addons['www-db']], [
              fixtures.attachments['acme-inc-www::HEROKU_POSTGRESQL_RED'], fixtures.attachments['acme-inc-www::DATABASE'],
            ])
            return run('acme-inc-www', function ({stdout}) {
              expect(stdout.indexOf('DATABASE')).to.be.lt(stdout.indexOf('HEROKU_POSTGRESQL_RED'))
            })
          })
          it('sorts foreign attachments by app', function () {
            setupMock('acme-inc-api', [fixtures.addons['www-db']], [
              fixtures.attachments['acme-inc-api::WWW_DB'], fixtures.attachments['acme-inc-dwh::WWW_DB'], fixtures.attachments['acme-inc-www::DATABASE'],
            ])
            return run('acme-inc-api', function ({stdout}) {
              expect(stdout.indexOf('as WWW_DB on ⬢ acme-inc-dwh')).to.be.lt(stdout.indexOf('as DATABASE on ⬢ acme-inc-www'))
            })
          })
          it('sorts foreign attachments for same app by name', function () {
            setupMock('acme-inc-api', [fixtures.addons['www-db']], [
              fixtures.attachments['acme-inc-api::WWW_DB'], fixtures.attachments['acme-inc-www::DATABASE'], fixtures.attachments['acme-inc-www::HEROKU_POSTGRESQL_RED'],
            ])
            return run('acme-inc-api', function ({stdout}) {
              expect(stdout.indexOf('as DATABASE on ⬢ acme-inc-www')).to.be.lt(stdout.indexOf('as HEROKU_POSTGRESQL_RED on ⬢ acme-inc-www'))
            })
          })
        })
      })
    })
    context('with a grandfathered add-on', function () {
      it('prints add-ons in a table with the grandfathered price', function () {
        const addon = structuredClone({...fixtures.addons['dwh-db'], billed_price: {cents: 10_000}})
        setupMock('acme-inc-dwh', [addon], [fixtures.attachments['acme-inc-dwh::DATABASE']])
        return run('acme-inc-dwh', function ({stdout}) {
          const actual = removeAllWhitespace(stdout)
          const expectedHeader = removeAllWhitespace(`
            Add-on    Plan                   Price        Max Price State`)
          expect(actual).to.include(expectedHeader)
          expect(actual).to.include(removeAllWhitespace('heroku-postgresql (dwh-db)'))
          expect(actual).to.include(removeAllWhitespace('standard-2 ~$0.139/hour $100/month created'))
          expect(actual).to.include(removeAllWhitespace('as DATABASE'))
          expect(actual).to.include(removeAllWhitespace('The table above shows add-ons and the attachments to the current app (⬢ acme-inc-dwh) or other apps.'))
        })
      })
    })
    context('with a contract add-on', function () {
      it('prints add-ons in a table with contract', function () {
        const addon = structuredClone({...fixtures.addons['dwh-db'], billed_price: {cents: 0, contract: true}})
        setupMock('acme-inc-dwh', [addon], [fixtures.attachments['acme-inc-dwh::DATABASE']])
        return run('acme-inc-dwh', function ({stdout}) {
          const actual = removeAllWhitespace(stdout)
          const expectedHeader = removeAllWhitespace(`
            Add-on    Plan                   Price        Max Price State`)
          expect(actual).to.include(expectedHeader)
          expect(actual).to.include(removeAllWhitespace('heroku-postgresql (dwh-db)'))
          expect(actual).to.include(removeAllWhitespace('standard-2 contract contract  created'))
          expect(actual).to.include(removeAllWhitespace('as DATABASE'))
          expect(actual).to.include(removeAllWhitespace('The table above shows add-ons and the attachments to the current app (⬢ acme-inc-dwh) or other apps.'))
        })
      })
    })

    it('prints add-on line for attachment when add-on info is missing from API (e.g. no permissions on billing app)', function () {
      setupMock('acme-inc-api', [], [fixtures.attachments['acme-inc-api::WWW_DB']])
      return run('acme-inc-api', function ({stdout}) {
        const actual = removeAllWhitespace(stdout)
        const expectedHeader = removeAllWhitespace(`
          Add-on    Plan                   Price        Max Price State`)
        expect(actual).to.include(expectedHeader)
        expect(actual).to.include(removeAllWhitespace('? (www-db)'))
        expect(actual).to.include(removeAllWhitespace('?    (billed to ⬢ acme-inc-www app) (billed to ⬢ acme-inc-www app)'))
        expect(actual).to.include(removeAllWhitespace('as WWW_DB'))
        expect(actual).to.include(removeAllWhitespace('The table above shows add-ons and the attachments to the current app (⬢ acme-inc-api) or other apps.'))
      })
    })

    it('lists every attachment of an add-on missing from the API, including those on other apps', function () {
      setupMock('acme-inc-api', [], [fixtures.attachments['acme-inc-api::WWW_DB'], fixtures.attachments['acme-inc-dwh::WWW_DB']])
      return run('acme-inc-api', function ({stdout}) {
        const actual = removeAllWhitespace(stdout)
        expect(actual).to.include(removeAllWhitespace('? (www-db)'))
        expect(actual).to.include(removeAllWhitespace('as WWW_DB on ⬢ acme-inc-dwh app'))
      })
    })
  })

  describe('--json', function () {
    function setupMock(addons: unknown[], attachments: unknown[] = []) {
      const listByAppStub = stub().resolves(addons)
      const fakePlatform = {
        addOn: {list: stub().resolves(addons), listByApp: listByAppStub},
        addOnAttachment: {list: stub().resolves(attachments), listByApp: stub().resolves(attachments)},
        withHeaders: stub().returns({addOn: {listByApp: listByAppStub}}),
      }
      sdkMock = mockSDKPlatform(fakePlatform)
      return fakePlatform
    }

    it('returns every add-on without attachments for --all', async function () {
      setupMock([sdkFixtures.addon, sdkFixtures.redisAddon])

      await expectJsonSnapshot(this, Cmd, ['--all'])
    })

    it('returns the app add-ons and their attachments for --app', async function () {
      setupMock([sdkFixtures.addon], [sdkFixtures.attachment, sdkFixtures.foreignAttachment, sdkFixtures.unrelatedAttachment])

      const {json} = await expectJsonSnapshot<AddonsDocument>(this, Cmd, ['--app', 'example'])
      expect(json.attachments.map(att => att.id)).to.deep.equal([sdkFixtures.attachment.id, sdkFixtures.foreignAttachment.id])
    })

    it('returns empty lists when the app has no add-ons', async function () {
      setupMock([])

      await expectJsonSnapshot(this, Cmd, ['--app', 'example'])
    })

    it('returns every attachment of an add-on attached to the app that the API didn\'t list', async function () {
      setupMock([], [sdkFixtures.hiddenAddonAttachment, sdkFixtures.unrelatedAttachment, sdkFixtures.foreignAttachment])

      const {json} = await expectJsonSnapshot<AddonsDocument>(this, Cmd, ['--app', 'example'])
      expect(json.addons).to.deep.equal([])
      expect(json.attachments.map(att => att.id)).to.deep.equal([sdkFixtures.hiddenAddonAttachment.id, sdkFixtures.unrelatedAttachment.id])
    })

    it('matches attachments by app ID', async function () {
      setupMock([], [sdkFixtures.hiddenAddonAttachment, sdkFixtures.foreignAttachment])

      const {json} = await expectJsonSnapshot<AddonsDocument>(this, Cmd, ['--app', sdkFixtures.hiddenAddonAttachment.app.id])
      expect(json.attachments.map(att => att.id)).to.deep.equal([sdkFixtures.hiddenAddonAttachment.id])
    })

    context('with sudo headers for another app', function () {
      const originalHeaders = process.env.HEROKU_HEADERS

      beforeEach(function () {
        process.env.HEROKU_HEADERS = JSON.stringify({'X-Heroku-Sudo': 'true'})
      })

      afterEach(function () {
        if (originalHeaders === undefined) delete process.env.HEROKU_HEADERS
        else process.env.HEROKU_HEADERS = originalHeaders
      })

      it('lists only the app\'s own attachments', async function () {
        const listByAppStub = stub().resolves([sdkFixtures.addon])
        const attachmentsByAppStub = stub().resolves([sdkFixtures.attachment])
        sdkMock = mockSDKPlatform({
          addOn: {list: stub(), listByApp: listByAppStub},
          addOnAttachment: {list: stub().rejects(new Error('unscoped attachments listed')), listByApp: attachmentsByAppStub},
          withHeaders: stub().returns({addOn: {listByApp: listByAppStub}}),
        })

        const {json} = await expectJsonSnapshot<AddonsDocument>(this, Cmd, ['--app', 'example'])
        expect(json.attachments).to.deep.equal([sdkFixtures.attachment])
        expect(attachmentsByAppStub.alwaysCalledWith('example')).to.be.true
      })
    })
  })
})
