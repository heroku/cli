import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {ux} from '@oclif/core/ux'
import tsheredoc from 'tsheredoc'

import {
  changedKeys, formatConfigChanges, latestRelease, releaseStatus,
} from '../../lib/config/changes.js'
import {createSDK} from '../../lib/sdk.js'

const heredoc = tsheredoc

export class ConfigUnset extends Command {
  static aliases = [
    'config:remove',
  ]
  static description = heredoc`
    unset one or more config vars

    Changing config vars creates a new release. Dynos read config vars when they start, so running dynos keep the previous values until they restart on the new release. The platform restarts them automatically, after the release phase succeeds if the app has one.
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
  }
  static strict = false

  async run(): Promise<{configVar: ConfigVar, release: Release}> {
    const {platform} = createSDK(this.heroku)
    const parsed = await this.parse(ConfigUnset)
    const {flags} = parsed
    const argv = parsed.argv as string[]

    if (argv.length === 0) {
      this.error('Usage: heroku config:unset KEY1 [KEY2 ...]\nMust specify KEY to unset.')
    }

    ux.action.start(`Unsetting ${argv.map(v => color.name(v)).join(', ')} on ${color.app(flags.app)}`)

    let before: ConfigVar
    let configVar: ConfigVar
    let release: Release
    try {
      // Read first: once the update lands, the previous values are only in the previous release.
      before = await platform.configVar.infoForApp(flags.app)
      // body will be like {FOO: null, BAR: null}
      configVar = await platform.configVar.update(flags.app, Object.fromEntries(argv.map(v => [v, null])))
      release = await latestRelease(platform, flags.app)
      ux.action.stop(releaseStatus(release, changedKeys(argv, before, configVar).length > 0))
    } catch (error) {
      ux.action.stop(color.red('!'))
      throw error
    }

    this.log(formatConfigChanges(argv, before, configVar, release))
    return {configVar, release}
  }
}
