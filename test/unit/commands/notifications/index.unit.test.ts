import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {NotificationListResult} from '@heroku/types/notifications'
import {expect} from 'chai'
import * as sinon from 'sinon'

import NotificationsIndex from '../../../../src/commands/notifications/index.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

type FakeNotifications = {
  notification: {
    list: sinon.SinonStub,
    update: sinon.SinonStub,
  }
}

type FakePlatform = {
  app: {
    info: sinon.SinonStub
  }
}

function buildFakeNotifications(): FakeNotifications {
  return {
    notification: {
      list: sinon.stub(),
      update: sinon.stub(),
    },
  }
}

function buildFakePlatform(): FakePlatform {
  return {
    app: {
      info: sinon.stub(),
    },
  }
}

describe('notifications', function () {
  const d = new Date()
  const notifications: NotificationListResult = [
    {
      body: 'msg',
      created_at: d.toString(),
      followup: [
        {body: 'followup', created_at: d.toString()},
      ],
      id: '101',
      read: false,
      target: {id: 'myapp', type: 'app'},
      title: 'title',
    },
    {
      body: 'msg',
      created_at: d.toString(),
      followup: [
        {body: 'followup', created_at: d.toString()},
      ],
      id: '102',
      read: true,
      target: {id: 'myapp', type: 'app'},
      title: 'title2',
    },
  ]

  let fakeNotifications: FakeNotifications
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakeNotifications = buildFakeNotifications()
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'notifications').get(() => fakeNotifications)
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  describe('no notifications', function () {
    describe('with app', function () {
      it('warns about no read notifications', async function () {
        fakePlatform.app.info.resolves({id: 'myapp', name: 'myapp'})
        fakeNotifications.notification.list.resolves([])

        const {stderr, stdout} = await runCommand(NotificationsIndex, ['-a', 'myapp', '--read'])

        expect(stdout).to.contain('You have no notifications on ⬢ myapp.\nRun heroku notifications --all to view notifications for all apps.\n')
        expect(unwrap(stderr)).to.be.empty
        expect(fakePlatform.app.info.calledOnceWithExactly('myapp')).to.equal(true)
        expect(fakeNotifications.notification.list.calledOnce).to.equal(true)
      })

      it('warns about no unread notifications', async function () {
        fakePlatform.app.info.resolves({id: 'myapp', name: 'myapp'})
        fakeNotifications.notification.list.resolves([])

        const {stderr, stdout} = await runCommand(NotificationsIndex, ['-a', 'myapp'])

        expect(stdout).to.contain('No unread notifications on ⬢ myapp.\nRun heroku notifications --all to view notifications for all apps.\n')
        expect(unwrap(stderr)).to.be.empty
      })
    })

    describe('no app', function () {
      it('warns about no read notifications', async function () {
        fakeNotifications.notification.list.resolves([])
        const {stderr, stdout} = await runCommand(NotificationsIndex, ['--read'])

        expect(stdout).to.contain('You have no notifications.\n')
        expect(unwrap(stderr)).to.be.empty
        expect(fakePlatform.app.info.called).to.equal(false)
        expect(fakeNotifications.notification.list.calledOnce).to.equal(true)
      })

      it('warns about no unread notifications', async function () {
        fakeNotifications.notification.list.resolves([])
        const {stderr, stdout} = await runCommand(NotificationsIndex, [])

        expect(stdout).to.contain('No unread notifications.\nRun heroku notifications --read to view read notifications.\n')
        expect(unwrap(stderr)).to.be.empty
      })
    })

    describe('with notifications', function () {
      it('shows all read app notifications', async function () {
        fakePlatform.app.info.resolves({id: 'myapp', name: 'myapp'})
        fakeNotifications.notification.list.resolves(notifications)

        const {stderr, stdout} = await runCommand(NotificationsIndex, ['-a', 'myapp', '--read'])

        expect(stdout).to.contain('=== Read Notifications for ⬢ myapp')
        expect(stdout).to.contain('ago')
        expect(stdout).to.contain('title')
        expect(stdout).to.contain('msg')
        expect(stdout).to.contain('followup')
        expect(stdout).to.contain('title2')
        expect(unwrap(stderr)).to.be.empty
        expect(fakeNotifications.notification.update.called).to.equal(false)
      })

      it('shows all unread notifications', async function () {
        fakeNotifications.notification.list.resolves(notifications)

        const {stderr, stdout} = await runCommand(NotificationsIndex, [])

        expect(stdout).to.contain('=== Unread Notifications')
        expect(stdout).to.contain('ago')
        expect(stdout).to.contain('title')
        expect(stdout).to.contain('msg')
        expect(stdout).to.contain('followup')
        expect(stdout).to.not.contain('title2')
        expect(unwrap(stderr)).to.be.empty
        expect(fakeNotifications.notification.update.calledOnceWithExactly('101', {read: true})).to.equal(true)
      })

      it('shows all read notifications as json', async function () {
        fakeNotifications.notification.list.resolves(notifications)

        const {stderr, stdout} = await runCommand(NotificationsIndex, ['--read', '--json'])

        expect(JSON.parse(stdout)[0].id).to.equal('101')
        expect(unwrap(stderr)).to.be.empty
      })
    })
  })
})
