import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args} from '@oclif/core'
import {ux} from '@oclif/core/ux'
import tsheredoc from 'tsheredoc'

import {
  configReleases, createdRelease, formatConfigChanges, releaseStatus,
} from '../../lib/config/changes.js'
import {booleanFlagWithValue} from '../../lib/config/flag-values.js'
import {latestRelease} from '../../lib/releases/releases.js'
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

  async run(): Promise<{configVar: ConfigVar, release?: Release}> {
    const withValue = booleanFlagWithValue(this.argv, ['json', 'prompt'])
    if (withValue) this.error(`--${withValue} doesn't take a value. Use --${withValue} on its own.`, {exit: 2})

    const {platform} = createSDK(this.heroku)
    const {args, flags} = await this.parse(ConfigUnset)
    const keys = [...new Set(args.KEY)]

    ux.action.start(`Unsetting ${keys.map(key => color.name(key)).join(', ')} on ${color.app(flags.app)}`)

    let before: ConfigVar
    let configVar: ConfigVar
    let previous: Release | undefined
    try {
      // Read first: once the update lands, the previous values are only in the previous release.
      [before, previous] = await Promise.all([platform.configVar.infoForApp(flags.app), latestRelease(platform, flags.app)])
      // body will be like {FOO: null, BAR: null}
      configVar = await platform.configVar.update(flags.app, Object.fromEntries(keys.map(key => [key, null])))
    } catch (error) {
      ux.action.stop(color.red('!'))
      throw error
    }

    const created = createdRelease(keys, before, configVar)
    const releases = configReleases(previous, await latestRelease(platform, flags.app), created)
    ux.action.stop(releaseStatus(releases, created))
    this.log(formatConfigChanges({
      after: configVar, before, created, keys, releases,
    }))
    // `release` is the release this update created: omitted when it created none, or when it can't be
    // told apart from another release (see ConfigReleases).
    return created && releases.after ? {configVar, release: releases.after} : {configVar}
  }
}
