import {Command} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {AddOnService} from '@heroku/types/3.sdk'

import {createSDK} from '../../lib/sdk.js'

export default class Services extends Command {
  static description = 'list all available add-on services'
  static enableJsonFlag = true
  static topic = 'addons'

  public async run(): Promise<AddOnService[]> {
    await this.parse(Services)
    const {platform} = createSDK(this.heroku)
    const services = await platform.addOnService.list()
    /* eslint-disable perfectionist/sort-objects */
    this.log(hux.table(services as unknown as Array<Record<string, unknown>>, {
      name: {
        header: 'Slug',
      },
      human_name: {
        header: 'Name',
      },
      state: {
        header: 'State',
      },
    }))
    /* eslint-enable perfectionist/sort-objects */
    this.log(`\nSee plans with ${color.code('heroku addons:plans SERVICE')}`)

    return services
  }
}
