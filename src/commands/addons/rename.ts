import {Command} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {AddOn} from '@heroku/types/3.sdk'
import {Args} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class Rename extends Command {
  static args = {
    addon_name: Args.string({description: 'unique identifier or globally unique name of the add-on', required: true}),
    new_name: Args.string({description: 'new globally unique name of the add-on', required: true}),
  }
  static description = 'rename an add-on'
  static enableJsonFlag = true
  static topic = 'addons'

  public async run(): Promise<AddOn> {
    const {args} = await this.parse(Rename)
    const {platform} = createSDK(this.heroku)
    const addon = await platform.addOn.info(args.addon_name)
    const renamed = await platform.addOn.update(addon.app!.id!, addon.id!, {name: args.new_name, plan: addon.plan!.name!})
    this.log(`${color.addon(args.addon_name)} successfully renamed to ${color.info(args.new_name)}.`)
    return renamed
  }
}
