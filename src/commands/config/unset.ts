import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args} from '@oclif/core'
import {ux} from '@oclif/core/ux'
import tsheredoc from 'tsheredoc'

import {
  ConfigChange, formatConfigChanges, releaseStatus, showValues,
} from '../../lib/config/changes.js'
import {booleanFlagWithValue} from '../../lib/config/flag-values.js'
import {configUpdateResult, updateConfigVars} from '../../lib/config/update.js'
import {createSDK} from '../../lib/sdk.js'

const heredoc = tsheredoc

export class ConfigUnset extends Command {
  static aliases = [
    'config:remove',
  ]
  static args = {
    KEY: Args.string({description: 'name of the config var to unset; pass more than one to unset several', multiple: true, required: true}),
  }
  static description = heredoc`
    unset one or more config vars

    Changing config vars creates a new release. Dynos read config vars when they start, so running dynos keep the previous values until they restart on the new release. The platform restarts them automatically, after the release phase succeeds if the app has one.

    When the output isn't a terminal, such as in CI logs or an agent's shell, the changes list only the names of the config vars, not their values. Use --show-values to show the values there too.
  `
  static enableJsonFlag = true
  static examples = [heredoc(`
${color.command('heroku config:unset RAILS_ENV')}
Unsetting RAILS_ENV on example... done, v10
=== Changes from v9 to v10

- RAILS_ENV=staging

Running dynos keep the v9 values until they restart on v10, which happens automatically.`), heredoc(`
${color.command('heroku config:unset RAILS_ENV RACK_ENV')}
Unsetting RAILS_ENV, RACK_ENV on example... done, v10
=== Changes from v9 to v10

- RAILS_ENV=staging
- RACK_ENV=staging

Running dynos keep the v9 values until they restart on v10, which happens automatically.`)]
  static flags = {
    app: flags.app({char: 'a', required: true}),
    remote: flags.remote({char: 'r'}),
    'show-values': flags.boolean({description: "show the values when the output isn't a terminal, such as in CI logs"}),
  }

  async run(): Promise<{configVar: ConfigVar, release?: Release}> {
    const withValue = booleanFlagWithValue(this.argv, ['json', 'prompt', 'show-values'])
    if (withValue) this.error(`--${withValue} doesn't take a value. Use --${withValue} on its own.`, {exit: 2})

    const {platform} = createSDK(this.heroku)
    const {args, flags} = await this.parse(ConfigUnset)
    const keys = [...new Set(args.KEY)]

    ux.action.start(`Unsetting ${keys.map(key => color.name(key)).join(', ')} on ${color.app(flags.app)}`)

    let change: ConfigChange
    try {
      change = await updateConfigVars(platform, flags.app, Object.fromEntries(keys.map(key => [key, null])))
    } catch (error) {
      ux.action.stop(color.red('!'))
      throw error
    }

    ux.action.stop(releaseStatus(change.releases, change.created))
    this.log(formatConfigChanges(change, {showValues: showValues(flags['show-values'])}))
    return configUpdateResult(change)
  }
}
