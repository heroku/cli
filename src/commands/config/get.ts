import type {ConfigVar} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args} from '@oclif/core'
import tsheredoc from 'tsheredoc'

import {configValue} from '../../lib/config/changes.js'
import {booleanFlagWithValue} from '../../lib/config/flag-values.js'
import {quote, shellNameWarning} from '../../lib/config/quote.js'
import {createSDK} from '../../lib/sdk.js'

const heredoc = tsheredoc

export class ConfigGet extends Command {
  static args = {
    KEY: Args.string({description: 'name of the config var to display; pass more than one to display several', required: true}),
  }
  static description = heredoc`
    display one or more config values for an app

    Values are printed one per line, in the order the keys are given, with an empty line for a key that isn't set. They're printed exactly as they're set, so the output can be used in scripts. With --shell, each one is printed as a KEY=value line with the value quoted for a POSIX shell. See config --help.
  `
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
  // See ConfigIndex.
  static jsonSuppressedBy: Array<keyof typeof ConfigGet.flags> = ['shell']
  static strict = false
  static usage = 'config:get KEY...'

  async run(): Promise<ConfigVar> {
    const withValue = booleanFlagWithValue(this.argv, ['json', 'shell'])
    if (withValue) this.error(`--${withValue} doesn't take a value. Use --${withValue} on its own.`, {exit: 2})

    const {platform} = createSDK(this.heroku)
    const {argv, flags} = await this.parse(ConfigGet)
    const keys = argv as string[]
    const config = await platform.configVar.infoForApp(flags.app)

    for (const key of keys) {
      const value = configValue(config, key) ?? ''
      this.log(flags.shell ? `${key}=${quote(value)}` : value)
    }

    const warning = flags.shell ? shellNameWarning(keys) : undefined
    if (warning) this.warn(warning)

    // The app's config vars, restricted to the requested keys. Keys that aren't set are omitted.
    return Object.fromEntries(keys.filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]))
  }
}
