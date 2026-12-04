import type {OauthClient} from '@heroku/types/3.sdk'

import {Command} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'

import {createSDK} from '../../lib/sdk.js'

export default class ClientsIndex extends Command {
  static description = 'list your OAuth clients'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku clients'),
    color.command("heroku clients --json | jq -r '.[].id'"),
  ]

  async run(): Promise<OauthClient[]> {
    const {platform} = createSDK(this.heroku)
    await this.parse(ClientsIndex)

    const clients = await platform.oauthClient.list()

    if (clients.length === 0) {
      this.log('No OAuth clients.')
    } else {
      // The table sorts its own display rows, so --json returns the SDK result unchanged
      // (API order).
      const rows = clients.map(({id, name, redirect_uri}) => ({id, name, redirect_uri}))
      /* eslint-disable perfectionist/sort-objects */
      this.log(hux.table(rows, {
        name: {get: row => color.name(row.name)},
        id: {},
        redirect_uri: {},
      }, {
        sort: 'name',
      }))
      /* eslint-enable perfectionist/sort-objects */
    }

    return clients
  }
}
