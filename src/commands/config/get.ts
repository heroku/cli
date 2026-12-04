import type {ConfigVar} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args} from '@oclif/core'

import {quote} from '../../lib/config/quote.js'
import {createSDK} from '../../lib/sdk.js'

export class ConfigGet extends Command {
  static args = {
    KEY: Args.string({description: 'key name of the config var value', required: true}),
  }
  static description = 'display a single config value for an app'
  static enableJsonFlag = true
  static examples = [
    `${color.command('heroku config:get RAILS_ENV')}
production`,
    color.command('heroku config:get RAILS_ENV RACK_ENV --json'),
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
    shell: flags.boolean({char: 's', description: 'output config vars in shell format (overrides HEROKU_CONTENT_TYPE=json)', exclusive: ['json']}),
  }
  static strict = false
  static usage = 'config:get KEY...'
  // See ConfigIndex: run() records --shell so it wins over HEROKU_CONTENT_TYPE=json.
  private shell = false

  public jsonEnabled(): boolean {
    return !this.shell && super.jsonEnabled()
  }

  async run(): Promise<ConfigVar> {
    const {platform} = createSDK(this.heroku)
    const {argv, flags} = await this.parse(ConfigGet)
    this.shell = flags.shell
    const keys = argv as string[]
    const config = await platform.configVar.infoForApp(flags.app)

    if (flags.shell) {
      for (const key of keys) {
        const v = config[key]
        this.log(`${key}=${quote(v || '')}`)
      }
    } else {
      for (const key of keys) {
        const v = config[key]
        this.log(v || '')
      }
    }

    // The app's config vars, restricted to the requested keys. Keys that aren't set are omitted.
    return Object.fromEntries(keys.filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]))
  }
}
