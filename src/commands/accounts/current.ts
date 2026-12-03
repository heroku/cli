import {Command, vars} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {DEFAULT_API_HOST} from '@heroku/heroku-credential-manager'
import {ux} from '@oclif/core/ux'

import AccountsModule from '../../lib/accounts/accounts.js'

export default class Current extends Command {
  static baseFlags = Command.baseFlagsWithoutPrompt()
  static description = 'display the current Heroku account'
  static example = `${color.command('heroku accounts:current')}`
  static promptFlagActive = false

  async run() {
    const accountName = await AccountsModule.current(this.heroku)
    if (accountName) {
      const host = vars.apiHost
      // Production is the default, so only name the host when the CLI is pointed somewhere else
      const on = host === DEFAULT_API_HOST ? '' : ` on ${color.info(host)}`
      this.log(hux.styledHeader(`Current account${on} is ${color.user(accountName)}`))
    } else {
      ux.error(`You haven't set an account.\n
      Run ${color.code('heroku accounts:add <account-name>')} to add an account to your cache or ${color.code('heroku accounts:set <account-name>')} to set the current account.`)
    }
  }
}
