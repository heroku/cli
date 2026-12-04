import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core/ux'
import tsheredoc from 'tsheredoc'

import {createdRelease, formatConfigChanges, releaseStatus} from '../../lib/config/changes.js'
import {booleanFlagWithValue} from '../../lib/config/flag-values.js'
import {latestRelease} from '../../lib/releases/releases.js'
import {createSDK} from '../../lib/sdk.js'

const heredoc = tsheredoc

export default class Set extends Command {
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
  static strict = false

  async run(): Promise<{configVar: ConfigVar, release?: Release}> {
    const withValue = booleanFlagWithValue(this.argv, ['json'])
    if (withValue) this.error(`--${withValue} doesn't take a value. Use --${withValue} on its own.`, {exit: 2})

    const {platform} = createSDK(this.heroku)
    const {argv: _argv, flags} = await this.parse(Set)
    const argv = _argv as string[]

    if (argv.length === 0) {
      ux.error('Usage: heroku config:set KEY1=VALUE1 [KEY2=VALUE2 ...]\nMust specify KEY and VALUE to set.', {exit: 1})
    }

    const vars: Record<string, string> = {}
    argv.forEach((v: string) => {
      const idx = v.indexOf('=')
      if (idx === -1) {
        ux.error(`${color.name(v)} is invalid. Must be in the format ${color.code('FOO=bar')}.`, {exit: 1})
      }

      vars[v.slice(0, idx)] = v.slice(idx + 1)
    })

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

    const releases = {after: await latestRelease(platform, flags.app), before: previous}
    const created = createdRelease(releases, keys, before, configVar)
    ux.action.stop(releaseStatus(releases, created))
    this.log(formatConfigChanges({
      after: configVar, before, created, keys, releases,
    }))
    await this.config.runHook('recache', {app: flags.app, type: 'config'})
    // `release` is the release this update created: omitted when it created none, or it couldn't be read.
    return created && releases.after ? {configVar, release: releases.after} : {configVar}
  }
}
