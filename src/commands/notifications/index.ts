import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {App} from '@heroku/types/3.sdk'
import {NotificationListResult} from '@heroku/types/notifications'
import {ux} from '@oclif/core/ux'
import wrap from 'word-wrap'

import {createSDK} from '../../lib/sdk.js'
import * as time from '../../lib/time.js'

type Notification = NotificationListResult[number]

export default class NotificationsIndex extends Command {
  static description = 'display notifications'
  static flags = {
    all: flags.boolean({description: 'view all notifications (not just the ones for the current app)'}),
    app: flags.app({required: false}),
    json: flags.boolean({description: 'output in json format'}),
    read: flags.boolean({description: 'show notifications already read'}),
    remote: flags.remote(),
  }
  static topic = 'notifications'

  async run() {
    const {flags} = await this.parse(NotificationsIndex)
    const {notifications: notificationsClient, platform} = createSDK(this.heroku)

    const app = flags.app && !flags.all ? await platform.app.info(flags.app) : null
    let notifications = await notificationsClient.notification.list()
    if (app) notifications = notifications.filter(n => n.target.id === app.id)
    if (!flags.read) {
      notifications = notifications.filter(n => !n.read)
      await Promise.all(notifications.map(n => notificationsClient.notification.update(n.id, {read: true})))
    }

    if (flags.json) {
      this.logJson(notifications)
      return notifications
    }

    if (notifications.length === 0) {
      if (flags.read) {
        if (app) ux.stdout(`You have no notifications on ${color.app(app.name)}.\nRun heroku notifications --all to view notifications for all apps.`)
        else ux.stdout('You have no notifications.')
      } else if (app) ux.stdout(`No unread notifications on ${color.app(app.name)}.\nRun ${color.code('heroku notifications --all')} to view notifications for all apps.`)
      else ux.stdout(`No unread notifications.\nRun ${color.code('heroku notifications --read')} to view read notifications.`)
    } else displayNotifications(notifications, app, flags.read)

    return notifications
  }
}

function displayNotifications(notifications: Notification[], app: App | null, readNotification: boolean) {
  const read = readNotification ? 'Read' : 'Unread'
  ux.stdout(hux.styledHeader(app ? `${read} Notifications for ${color.app(app.name)}` : `${read} Notifications`))
  for (const n of notifications) {
    ux.stdout(color.info(`\n${n.title}\n`))
    ux.stdout(wrap(`\n${color.gray(time.ago(new Date(n.created_at)))}\n${n.body}`, {width: 80}))
    for (const followup of n.followup) {
      ux.stdout()
      ux.stdout(wrap(`${color.gray(time.ago(new Date(followup.created_at)))}\n${followup.body}`, {width: 80}))
    }
  }
}
