import {Command} from '@heroku-cli/command'
import {keyExtensions} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core/ux'

import {createSDK} from '../../lib/sdk.js'

export default class Clear extends Command {
  static baseFlags = Command.baseFlagsWithoutPrompt()
  static description = 'remove all SSH keys for current user'
  static promptFlagActive = false

  async run() {
    await this.parse(Clear)
    const {platform} = createSDK(this.heroku, {extensions: [keyExtensions]})

    ux.action.start('Removing all SSH keys')
    await platform.key.clear()
    ux.action.stop()
  }
}
