import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {domainExtensions} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core/ux'

import {createSDK} from '../../lib/sdk.js'

export default class DomainsClear extends Command {
  static description = 'remove all domains from an app'
  static enableJsonFlag = true
  static examples = [`${color.command('heroku domains:clear')}`]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }

  async run(): Promise<{app: string}> {
    const {flags} = await this.parse(DomainsClear)
    const {platform} = createSDK(this.heroku, {extensions: [domainExtensions]})

    ux.action.start(`Removing all domains from ${color.app(flags.app)}`)
    await platform.domain.clear(flags.app)
    ux.action.stop()
    // The API returns nothing for this, so return the app that was cleared.
    return {app: flags.app}
  }
}
