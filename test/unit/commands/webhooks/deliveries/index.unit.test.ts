import {runCommand} from '@heroku-cli/test-utils'
import {HerokuApiClient} from '@heroku/heroku-fetch'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Index from '../../../../../src/commands/webhooks/deliveries/index.js'
import normalizeTableOutput from '../../../../helpers/utils/normalize-table-output.js'

type FakePlatform = {
  appWebhookDelivery: {list: sinon.SinonStub}
  pipelineWebhookDelivery: {list: sinon.SinonStub}
  withHeaders: sinon.SinonStub,
}

function buildFakePlatform(): FakePlatform {
  const platform: FakePlatform = {
    appWebhookDelivery: {list: sinon.stub()},
    pipelineWebhookDelivery: {list: sinon.stub()},
    withHeaders: sinon.stub(),
  }
  platform.withHeaders.returns(platform)
  return platform
}

describe('webhooks:deliveries', function () {
  let api: sinon.SinonStub
  let fakePlatform: FakePlatform
  const range = 'seq ..; order=desc,max=1000'

  beforeEach(function () {
    api = sinon.stub(HerokuApiClient.prototype, 'get')
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  describe('app webhooks', function () {
    it('lists webhooks deliveries for app webhooks', async function () {
      fakePlatform.appWebhookDelivery.list.resolves([
        {
          created_at: '2017-08-17T20:22:38Z',
          event: {
            id: '55555555-5555-5555-5555-555555555555',
            include: 'api:build',
          },
          id: '66666666-6666-6666-6666-666666666666',
          num_attempts: 4,
          status: 'pending',
          webhook: {
            id: '44444444-4444-4444-4444-444444444444',
            level: 'notify',
          },
        },
        {
          created_at: '2017-08-17T20:22:37Z',
          event: {
            id: '88888888-8888-8888-8888-888888888888',
            include: 'api:build',
          },
          id: '99999999-9999-9999-9999-999999999999',
          last_attempt: {
            code: 401,
            error_class: 'Foobar',
          },
          next_attempt_at: '2017-08-17T20:22:39Z',
          num_attempts: 4,
          status: 'retrying',
          webhook: {
            id: '77777777-7777-7777-7777-777777777777',
            level: 'notify',
          },
        },
      ])

      const {stdout} = await runCommand(Index, ['--app', 'example-app'])

      expect(normalizeTableOutput(stdout)).to.equal(normalizeTableOutput(`
        Delivery ID                          Created              Status   Include   Level  Attempts Code Error  Next Attempt
        99999999-9999-9999-9999-999999999999 2017-08-17T20:22:37Z retrying api:build notify 4        401  Foobar 2017-08-17T20:22:39Z
        66666666-6666-6666-6666-666666666666 2017-08-17T20:22:38Z pending  api:build notify 4
      `))
      expect(fakePlatform.withHeaders.calledOnceWithExactly({Range: range})).to.equal(true)
      expect(fakePlatform.appWebhookDelivery.list.calledOnceWithExactly('example-app')).to.equal(true)
    })

    it('lists webhook deliveries for app webhooks filtered by status', async function () {
      api.withArgs('/apps/example-app/webhook-deliveries?eq[status]=pending').resolves({
        json: async () => [
          {
            created_at: '2017-08-17T20:22:38Z',
            event: {
              id: '55555555-5555-5555-5555-555555555555',
              include: 'api:build',
            },
            id: '66666666-6666-6666-6666-666666666666',
            num_attempts: 4,
            status: 'pending',
            webhook: {
              id: '44444444-4444-4444-4444-444444444444',
              level: 'notify',
            },
          },
        ],
      })

      const {stdout} = await runCommand(Index, ['--app', 'example-app', '--status', 'pending'])

      expect(normalizeTableOutput(stdout)).to.equal(normalizeTableOutput(`
        Delivery ID                          Created              Status   Include   Level  Attempts Code Error  Next Attempt
        66666666-6666-6666-6666-666666666666 2017-08-17T20:22:38Z pending  api:build notify 4
      `))
      expect(api.calledOnce).to.equal(true)
      expect(fakePlatform.appWebhookDelivery.list.called).to.equal(false)
    })

    it('only shows 1000 webhook deliveries', async function () {
      const delivery = {
        created_at: '2017-08-17T20:22:38Z',
        event: {
          id: '55555555-5555-5555-5555-555555555555',
          include: 'api:build',
        },
        id: '66666666-6666-6666-6666-666666666666',
        num_attempts: 4,
        status: 'pending',
        webhook: {
          id: '44444444-4444-4444-4444-444444444444',
          level: 'notify',
        },
      }

      fakePlatform.appWebhookDelivery.list.resolves(new Array(1000).fill(delivery)) // eslint-disable-line unicorn/no-new-array

      const {stderr, stdout} = await runCommand(Index, ['--app', 'example-app'])

      const actualRows = normalizeTableOutput(stdout).split('\n')
      const expectedRows = normalizeTableOutput(`
        Delivery ID                          Created              Status  Include   Level  Attempts Code Error Next Attempt
        66666666-6666-6666-6666-666666666666 2017-08-17T20:22:38Z pending api:build notify 4
      `).split('\n')

      const angleBrackets = process.platform === 'win32' ? '»' : '›'

      const headerRowCount = 1
      const dataRowsCount = 1000
      expect(actualRows.length).to.equal(headerRowCount + dataRowsCount)

      expect(actualRows[0]).to.equal(expectedRows[0])
      expect(actualRows[1]).to.equal(expectedRows[1])

      expect(stderr).to.include(` ${angleBrackets}   Warning: Only showing the 1000 most recent deliveries\n ${angleBrackets}   Warning: It is possible to filter deliveries by using the --status flag\n`)
    })

    it('lists empty deliveries', async function () {
      fakePlatform.appWebhookDelivery.list.resolves([])

      const {stderr, stdout} = await runCommand(Index, ['--app', 'example-app'])

      expect(stderr).to.equal('')
      expect(stdout.trim()).to.equal('⬢ example-app has no deliveries')
    })
  })

  describe('pipeline webhooks', function () {
    it('lists webhooks deliveries for pipeline webhooks', async function () {
      fakePlatform.pipelineWebhookDelivery.list.resolves([
        {
          created_at: '2017-08-17T20:22:38Z',
          event: {
            id: '55555555-5555-5555-5555-555555555555',
            include: 'api:build',
          },
          id: '66666666-6666-6666-6666-666666666666',
          num_attempts: 4,
          status: 'pending',
          webhook: {
            id: '44444444-4444-4444-4444-444444444444',
            level: 'notify',
          },
        },
        {
          created_at: '2017-08-17T20:22:37Z',
          event: {
            id: '88888888-8888-8888-8888-888888888888',
            include: 'api:build',
          },
          id: '99999999-9999-9999-9999-999999999999',
          last_attempt: {
            code: 401,
            error_class: 'Foobar',
          },
          next_attempt_at: '2017-08-17T20:22:39Z',
          num_attempts: 4,
          status: 'retrying',
          webhook: {
            id: '77777777-7777-7777-7777-777777777777',
            level: 'notify',
          },
        },
      ])

      const {stdout} = await runCommand(Index, ['--pipeline', 'example-pipeline'])

      expect(normalizeTableOutput(stdout)).to.equal(normalizeTableOutput(`
        Delivery ID                          Created              Status   Include   Level  Attempts Code Error  Next Attempt
        99999999-9999-9999-9999-999999999999 2017-08-17T20:22:37Z retrying api:build notify 4        401  Foobar 2017-08-17T20:22:39Z
        66666666-6666-6666-6666-666666666666 2017-08-17T20:22:38Z pending  api:build notify 4
      `))
      expect(fakePlatform.withHeaders.calledOnceWithExactly({Range: range})).to.equal(true)
      expect(fakePlatform.pipelineWebhookDelivery.list.calledOnceWithExactly('example-pipeline')).to.equal(true)
    })

    it('lists empty webhooks deliveries for pipeline webhooks', async function () {
      fakePlatform.pipelineWebhookDelivery.list.resolves([])

      const {stderr, stdout} = await runCommand(Index, ['--pipeline', 'example-pipeline'])

      expect(stderr).to.equal('')
      expect(stdout.trim()).to.equal('example-pipeline has no deliveries')
    })
  })
})
