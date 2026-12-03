import {Command} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args, ux} from '@oclif/core'

import AccountsModule from '../../lib/accounts/accounts.js'

export default class Remove extends Command {
  static args = {
    name: Args.string({description: 'name of Heroku account to remove', required: true}),
  }
  static description = 'remove a Heroku account from your cache and delete its saved credential'
  static example = `${color.command('heroku accounts:remove my-account')}`

  async run() {
    const {args} = await this.parse(Remove)
    const {name} = args

    const accounts = await AccountsModule.list()
    const account = accounts.find(a => a.name === name || a.username === name)

    if (!account) {
      ux.error(`${name} doesn't exist in your accounts cache.`)
    }

    // `current` returns an alias. Compare emails, since removal deletes the
    // credential saved for this email, so any alias with the logged-in email
    // would log you out, whether it was given by alias or email.
    const currentAlias = await AccountsModule.current(this.heroku)
    const currentEmail = currentAlias ? accounts.find(a => a.name === currentAlias)?.username : undefined
    if (currentEmail !== undefined && account.username === currentEmail) {
      ux.error(`${name} is the current account. To log out, run ${color.command('heroku logout')}.`)
    }

    // `name` may be the email; the alias file is named by the alias
    await AccountsModule.remove(account.name ?? name)
  }
}
