import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color} from '@heroku/heroku-cli-util'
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

export default class Set extends Command {
  static args = {
    'KEY=VALUE': Args.string({description: 'config var to set, as KEY=VALUE; pass more than one to set several', multiple: true, required: true}),
  }
  static description = heredoc`
    set one or more config vars

    Changing config vars creates a new release. Dynos read config vars when they start, so running dynos keep the previous values until they restart on the new release. The platform restarts them automatically, after the release phase succeeds if the app has one.
  `
  static enableJsonFlag = true
  static examples = [heredoc(`
${color.command('heroku config:set RAILS_ENV=staging')}
Setting RAILS_ENV on example... done, v10
=== Changes from v9 to v10

- RAILS_ENV=production
+ RAILS_ENV=staging

Running dynos keep the v9 values until they restart on v10, which happens automatically.`), heredoc(`
${color.command('heroku config:set RAILS_ENV=staging RACK_ENV=staging')}
Setting RAILS_ENV, RACK_ENV on example... done, v11
=== Changes from v10 to v11

  RAILS_ENV=staging
+ RACK_ENV=staging

Running dynos keep the v10 values until they restart on v11, which happens automatically.`), color.command('heroku config:set RAILS_ENV=staging --json | jq .release.version')]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }
  static hiddenAliases = ['config:add']

  async run(): Promise<{configVar: ConfigVar, release?: Release}> {
    const withValue = booleanFlagWithValue(this.argv, ['json', 'prompt'])
    if (withValue) this.error(`--${withValue} doesn't take a value. Use --${withValue} on its own.`, {exit: 2})

    const {platform} = createSDK(this.heroku)
    const {args, flags} = await this.parse(Set)

    // Object.fromEntries, not assignment, so a key like __proto__ is kept as a key.
    const vars: Record<string, string> = Object.fromEntries(args['KEY=VALUE'].map(v => {
      const idx = v.indexOf('=')
      if (idx === -1) {
        ux.error(`${color.name(v)} is invalid. Must be in the format ${color.code('FOO=bar')}.`, {exit: 1})
      }

      return [v.slice(0, idx), v.slice(idx + 1)]
    }))

    const keys = Object.keys(vars)
    ux.action.start(`Setting ${keys.map(key => color.name(key)).join(', ')} on ${color.app(flags.app)}`)

    let before: ConfigVar
    let configVar: ConfigVar
    let previous: Release | undefined
    try {
      // Read first: once the update lands, the previous values are only in the previous release.
      [before, previous] = await Promise.all([platform.configVar.infoForApp(flags.app), latestRelease(platform, flags.app)])
      configVar = await platform.configVar.update(flags.app, vars)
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
    await this.config.runHook('recache', {app: flags.app, type: 'config'})
    // `release` is the release this update created: omitted when it created none, or when it can't be
    // told apart from another release (see ConfigReleases).
    return created && releases.after ? {configVar, release: releases.after} : {configVar}
  }
}
