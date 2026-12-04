import type {OauthClient} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args, ux} from '@oclif/core'

import {validateURL} from '../../lib/clients/clients.js'
import {createSDK} from '../../lib/sdk.js'

interface Updates {
  name?: string;
  redirect_uri?: string;
}

const isEmpty = (o: Updates) => Object.keys(o).length === 0

const getUpdates = (flags: any) => {
  const updates: Updates = {}

  if (flags.url) updates.redirect_uri = validateURL(flags.url)
  if (flags.name) updates.name = flags.name

  return updates
}

export default class ClientsUpdate extends Command {
  static args = {
    id: Args.string({description: 'ID of the OAuth client', required: true}),
  }
  static description = 'update OAuth client'
  static enableJsonFlag = true
  static examples = [
    color.command('heroku clients:update 3e304bda-d376-4278-bdea-6d6c08aa1359 --url https://amazing-client.herokuapp.com/auth/heroku/callback'),
    color.command('heroku clients:update 3e304bda-d376-4278-bdea-6d6c08aa1359 --name "Amazing" --json'),
  ]
  static flags = {
    name: flags.string({char: 'n', description: 'change the client name'}),
    url: flags.string({description: 'change the client redirect URL (redirect_uri)'}),
  }

  async run(): Promise<OauthClient> {
    const {platform} = createSDK(this.heroku)
    const {args, flags} = await this.parse(ClientsUpdate)
    const body = getUpdates(flags)

    if (isEmpty(body)) this.error('No changes provided.')

    ux.action.start(`Updating ${color.name(args.id)}`)

    const client = await platform.oauthClient.update(args.id, body)

    ux.action.stop()

    return client
  }
}
