import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {HerokuSDK} from '@heroku/sdk'

import {latestRelease} from '../releases/releases.js'
import {ConfigChange, configReleases, createdRelease} from './changes.js'

type Platform = HerokuSDK['platform']

/** The vars to update: a string sets a key, and null removes it. */
export type ConfigUpdate = Parameters<Platform['configVar']['update']>[1]

/**
 * Updates the app's config vars, as `config:set` and `config:unset` do, and works out what changed
 * and which release the update created. The config vars and the newest release are read before the
 * update, because once it lands the previous values are only in the previous release.
 */
export async function updateConfigVars(platform: Platform, app: string, vars: ConfigUpdate): Promise<ConfigChange> {
  const keys = Object.keys(vars)
  const [before, previous] = await Promise.all([platform.configVar.infoForApp(app), latestRelease(platform, app)])
  const after = await platform.configVar.update(app, vars)
  const created = createdRelease(keys, before, after)
  const releases = configReleases(previous, await latestRelease(platform, app), created)
  return {
    after, before, created, keys, releases,
  }
}

/**
 * The `--json` result for an update: the app's config vars, and the release the update created. The
 * release is omitted when it created none, or when it can't be told apart from another release (see
 * `ConfigReleases`).
 */
export function configUpdateResult({after, created, releases}: ConfigChange): {configVar: ConfigVar, release?: Release} {
  return created && releases.after ? {configVar: after, release: releases.after} : {configVar: after}
}
