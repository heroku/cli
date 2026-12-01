import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {color, hux} from '@heroku/heroku-cli-util'
import {addOnExtensions} from '@heroku/sdk/extensions/platform'
import {DescribedAddOn} from '@heroku/sdk/resources/platform/add-on'
import {Args} from '@oclif/core'

import {formatPrice, formatState} from '../../lib/addons/util.js'
import {createSDK} from '../../lib/sdk.js'

const topic = 'addons'

export default class Info extends Command {
  static args = {
    addon: Args.string({description: 'unique identifier or globally unique name of the add-on', required: true}),
  }
  static description = 'show detailed add-on resource and attachment information'
  static enableJsonFlag = true
  static flags = {
    app: flags.app(),
    remote: flags.remote(),
  }
  static topic = topic
  static usage = `${topic}:info ADDON`

  public async run(): Promise<DescribedAddOn> {
    const {args, flags} = await this.parse(Info)
    const {app} = flags

    const {platform} = createSDK(this.heroku, {extensions: [addOnExtensions]})
    const addon = await platform.addOn.describe(args.addon, {appIdentity: app})

    const plan = addon.plan as undefined | {name?: string; price?: Heroku.AddOn['price']}

    this.log(hux.styledHeader(color.addon(addon.name ?? '')))
    /* eslint-disable perfectionist/sort-objects */
    this.log(hux.styledObject({
      Plan: plan?.name,
      Price: formatPrice({hourly: true, price: plan?.price}),
      'Max Price': formatPrice({hourly: false, price: plan?.price}),
      Attachments: addon.attachments.map(att => [
        color.app(att.app?.name || ''), color.attachment(att.name || ''),
      ].join('::')).sort(),
      'Owning app': color.app(addon.app.name ?? ''),
      'Installed at': (new Date(addon.created_at ?? ''))
        .toString(),
      State: formatState(addon.state),
    }))
    /* eslint-enable perfectionist/sort-objects */
    return addon
  }
}
