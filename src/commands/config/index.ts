import type {ConfigVar} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import tsheredoc from 'tsheredoc'

import {quote} from '../../lib/config/quote.js'
import {createSDK} from '../../lib/sdk.js'

const heredoc = tsheredoc

export class ConfigIndex extends Command {
  static description = heredoc`
    display the config vars for an app

    These are the values in the app's latest release. Dynos that haven't restarted on that release yet still use the previous values.
  `
  static enableJsonFlag = true
  static examples = [
    color.command('heroku config --json | jq -r .DATABASE_URL'),
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
    shell: flags.boolean({char: 's', description: 'output config vars in shell format (overrides HEROKU_CONTENT_TYPE=json)', exclusive: ['json']}),
  }
  // oclif decides JSON mode by calling jsonEnabled() with no arguments, including after run()
  // returns (to print the result) and in catch(). Parsed flags aren't visible there, so run()
  // records --shell here. --shell with --json is rejected by `exclusive`; this only makes --shell
  // win over HEROKU_CONTENT_TYPE=json, so `heroku config --shell > .env` still writes shell lines.
  private shell = false

  public jsonEnabled(): boolean {
    return !this.shell && super.jsonEnabled()
  }

  async run(): Promise<ConfigVar> {
    const {platform} = createSDK(this.heroku)
    const {flags} = await this.parse(ConfigIndex)
    this.shell = flags.shell
    const config = await platform.configVar.infoForApp(flags.app)
    if (flags.shell) {
      for (const [k, v] of Object.entries(config)) this.log(`${k}=${quote(v)}`)
    } else {
      this.log(hux.styledHeader(`${color.app(flags.app)} Config Vars`))
      const coloredConfig = Object.fromEntries(Object.entries(config).map(([key, value]) => [color.name(key), value]))
      this.log(hux.styledObject(coloredConfig))
    }

    return config
  }
}
