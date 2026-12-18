import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import {addDays} from 'date-fns'
import * as sinon from 'sinon'

import Index from '../../../../../src/commands/webhooks/events/index.js'
import normalizeTableOutput from '../../../../helpers/utils/normalize-table-output.js'

type FakePlatform = {
  appWebhookEvent: {list: sinon.SinonStub}
  pipelineWebhookEvent: {list: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    appWebhookEvent: {list: sinon.stub()},
    pipelineWebhookEvent: {list: sinon.stub()},
  }
}

describe('webhooks:events', function () {
  let fakePlatform: FakePlatform
  const deprecationWarning = 'Warning: heroku webhooks:event is deprecated, please use heroku'
  const deprecationWarning2 = 'webhooks:deliveries'

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  describe('app webhooks', function () {
    it('lists app webhook events', async function () {
      fakePlatform.appWebhookEvent.list.resolves([{
        id: '99999999-9999-9999-9999-999999999999',
        payload: {
          action: 'create',
          published_at: '2016-08-31T21:55:06Z',
          resource: 'api:release',
        },
      }])

      const {stderr, stdout} = await runCommand(Index, ['--app', 'example-app'])

      expect(stderr).to.include(deprecationWarning)
      expect(stderr).to.include(deprecationWarning2)
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('Event ID                             Resource    Action Published At'))
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('99999999-9999-9999-9999-999999999999 api:release create 2016-08-31T21:55:06Z'))
      expect(fakePlatform.appWebhookEvent.list.calledOnceWithExactly('example-app')).to.equal(true)
    })

    it('displays an empty events message', async function () {
      fakePlatform.appWebhookEvent.list.resolves([])

      const {stderr, stdout} = await runCommand(Index, ['--app', 'example-app'])

      expect(stderr).to.include(deprecationWarning)
      expect(stderr).to.include(deprecationWarning2)
      expect(stdout).to.contain('example-app has no events')
    })
  })

  describe('pipeline webhooks', function () {
    it('lists pipeline webhook events', async function () {
      fakePlatform.pipelineWebhookEvent.list.resolves([{
        id: '99999999-9999-9999-9999-999999999999',
        payload: {
          action: 'create',
          published_at: '2016-08-31T21:55:06Z',
          resource: 'api:release',
        },
      }])

      const {stderr, stdout} = await runCommand(Index, ['--pipeline', 'example-pipeline'])

      expect(stderr).to.include(deprecationWarning)
      expect(stderr).to.include(deprecationWarning2)
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('Event ID                             Resource    Action Published At'))
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('99999999-9999-9999-9999-999999999999 api:release create 2016-08-31T21:55:06Z'))
      expect(fakePlatform.pipelineWebhookEvent.list.calledOnceWithExactly('example-pipeline')).to.equal(true)
    })

    it('displays an empty events message', async function () {
      fakePlatform.pipelineWebhookEvent.list.resolves([])

      const {stderr, stdout} = await runCommand(Index, ['--pipeline', 'example-pipeline'])

      expect(stderr).to.include(deprecationWarning)
      expect(stderr).to.include(deprecationWarning2)
      expect(stdout).to.equal('example-pipeline has no events\n')
    })
  })

  describe('by default the table is sorted by "created_at"', function () {
    const firstDate = new Date('2019-06-11T14:20:42Z')
    const secondDate = addDays(new Date(firstDate), 1)
    const thirdDate = addDays(new Date(firstDate), 2)

    it('displays webhooks sorted by "created_at"', async function () {
      fakePlatform.appWebhookEvent.list.resolves([
        // the returned ordered from the api is not ordered by
        // "created_at" but the results displayed by the cli
        // in the table *are* ordered by "created_at"

        // first date
        {
          created_at: firstDate.toISOString(),
          id: '00000000-0000-0000-0000-000000000000',
          payload: {
            action: 'create',
            published_at: '2019-06-15T14:20:42Z',
            resource: 'api:release',
          },
        },

        // third date
        {
          created_at: thirdDate.toISOString(),
          id: '11111111-1111-1111-1111-111111111111',
          payload: {
            action: 'create',
            published_at: '2019-06-15T14:20:42Z',
            resource: 'api:release',
          },
        },

        // second date
        {
          created_at: secondDate.toISOString(),
          id: '22222222-2222-2222-2222-222222222222',
          payload: {
            action: 'create',
            published_at: '2019-06-15T14:20:42Z',
            resource: 'api:release',
          },
        },
      ])

      const {stderr, stdout} = await runCommand(Index, ['--app', 'example-app'])

      expect(stderr).to.include(deprecationWarning)
      expect(stderr).to.include(deprecationWarning2)
      // Note: The table is sorted by "created_at" date even though
      // it is not displayed in the table
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('Event ID                             Resource    Action Published At'))
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('00000000-0000-0000-0000-000000000000 api:release create 2019-06-15T14:20:42Z'))
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('22222222-2222-2222-2222-222222222222 api:release create 2019-06-15T14:20:42Z'))
      expect(normalizeTableOutput(stdout)).to.contain(normalizeTableOutput('11111111-1111-1111-1111-111111111111 api:release create 2019-06-15T14:20:42Z'))
    })
  })
})
