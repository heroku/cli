import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {AddOnAttachment, Release} from '@heroku/types/3.sdk'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class Detach extends Command {
  static args = {
    attachment_name: Args.string({description: 'unique identifier of the add-on attachment', required: true}),
  }
  static description = 'detach an existing add-on resource from an app'
  static enableJsonFlag = true
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }
  static topic = 'addons'

  public async run(): Promise<{attachment: AddOnAttachment, release?: Release}> {
    const {args, flags} = await this.parse(Detach)
    const {app} = flags
    const {platform} = createSDK(this.heroku)
    const attachment = await platform.addOnAttachment.infoByApp(app, args.attachment_name)

    ux.action.start(`Detaching ${color.attachment(attachment.name || '')} to ${color.addon(attachment.addon?.name || '')} from ${color.app(app)}`)

    const detached = await platform.addOnAttachment.delete(attachment.id!)

    ux.action.stop()

    ux.action.start(`Unsetting ${color.attachment(attachment.name || '')} config vars and restarting ${color.app(app)}`)

    const releases = await platform
      .withHeaders({Range: 'version ..; max=1, order=desc'})
      .release.list(app)

    ux.action.stop(releases[0] ? `done, v${releases[0].version}` : 'done')

    return {attachment: detached, release: releases[0]}
  }
}
