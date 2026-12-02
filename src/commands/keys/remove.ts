import {Command} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {keyExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import {createSDK} from '../../lib/sdk.js'

export default class Remove extends Command {
  static args = {
    key: Args.string({description: 'email address of the user', required: true}),
  }
  static description = 'remove an SSH key from the user'
  static example = `${color.command('heroku keys:remove email@example.com')}
Removing email@example.com SSH key... done`

  async run() {
    const {args} = await this.parse(Remove)
    const {platform} = createSDK(this.heroku, {extensions: [keyExtensions]})

    ux.action.start(`Removing ${color.cyan(args.key)} SSH key`)
    await platform.key.removeByComment(args.key)
    ux.action.stop()
  }
}
