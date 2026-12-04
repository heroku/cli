import type {HerokuSDK} from '@heroku/sdk'
import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {color, hux} from '@heroku/heroku-cli-util'

import {quote} from './quote.js'

type Platform = HerokuSDK['platform']

/** The releases around a config update: the newest one before it, and the newest one after it. */
export interface ConfigReleases {
  /** The newest release after the update, or undefined if it couldn't be read. */
  after?: Release
  /** The newest release before the update, or undefined if it couldn't be read. */
  before?: Release
}

/**
 * The app's newest release, or undefined when the app has none or the lookup fails. Config
 * commands use it only to label their output, so a failed lookup mustn't fail a command whose
 * update already landed.
 */
export async function latestRelease(platform: Platform, app: string): Promise<Release | undefined> {
  try {
    const [release] = await platform
      .withHeaders({Range: 'version ..; order=desc,max=1'})
      .release.list(app)
    return release
  } catch {
    return undefined
  }
}

/**
 * `config[key]`, or undefined when the key isn't set. Config vars are a plain object, so a bare
 * lookup of a key like `constructor` would return the Object.prototype member.
 */
export function configValue(config: ConfigVar, key: string): string | undefined {
  return Object.hasOwn(config, key) ? config[key] : undefined
}

/** The keys whose values differ between `before` and `after`. */
export function changedKeys(keys: string[], before: ConfigVar, after: ConfigVar): string[] {
  return keys.filter(key => configValue(before, key) !== configValue(after, key))
}

/**
 * Whether the update created a release. The platform creates one only when an update changes a
 * value: setting a var to the value it already has, or unsetting one that isn't set, creates none.
 * Comparing release versions stays right when someone else changes the same keys at the same
 * time; comparing values is the fallback when either release couldn't be read.
 */
export function createdRelease(releases: ConfigReleases, keys: string[], before: ConfigVar, after: ConfigVar): boolean {
  if (releases.before && releases.after) return releases.after.version > releases.before.version
  return changedKeys(keys, before, after).length > 0
}

function version(release: Release): string {
  return color.name(`v${release.version}`)
}

/** The spinner's closing text: the release the update created, or the current one when it changed nothing. */
export function releaseStatus({after}: ConfigReleases, created: boolean): string {
  if (!after) return created ? 'done' : 'done, no changes'
  return created ? `done, ${version(after)}` : `done, no changes (still ${version(after)})`
}

/**
 * When the new values take effect. Dynos read config vars when they start, so running dynos keep
 * the previous release's values until the platform restarts them on the new one, which it does
 * automatically: right away, or once the release phase succeeds if the app has one (the release is
 * `pending` until then). If the release phase fails, the dynos aren't restarted.
 */
export function restartNote({after, before}: ConfigReleases): string {
  const from = before ? `the ${version(before)} values` : 'the previous values'
  if (!after) return `Running dynos keep ${from} until they restart on the new release, which happens automatically.`

  const to = version(after)
  switch (after.status) {
    case 'failed': {
      return `${to}'s release phase failed, so running dynos keep ${from}.`
    }

    case 'pending': {
      return `${to}'s release phase is still running. Running dynos keep ${from} until it succeeds and they restart on ${to}.`
    }

    default: {
      return `Running dynos keep ${from} until they restart on ${to}, which happens automatically.`
    }
  }
}

function header({after, before}: ConfigReleases): string {
  if (before && after) return `Changes from ${version(before)} to ${version(after)}`
  if (after) return `Changes in ${version(after)}`
  return 'Changes'
}

/**
 * The changes an update made to `keys`, as diff lines under a header naming the releases before and
 * after it: `- KEY=old` in red, `+ KEY=new` in green, and `  KEY=value` for a key left unchanged.
 * Values are quoted as `config --shell` and `config:edit` quote them, so a multi-line value stays on
 * one line. A closing line says when the new values take effect.
 */
export interface ConfigChange {
  /** The app's config vars after the update. */
  after: ConfigVar
  /** The app's config vars before the update. */
  before: ConfigVar
  /** Whether the update created a release; see {@link createdRelease}. */
  created: boolean
  /** The keys the command was given, in order. */
  keys: string[]
  releases: ConfigReleases
}

export function formatConfigChanges({after, before, created, keys, releases}: ConfigChange): string {
  const unique = [...new Set(keys)]
  if (!created) {
    return `No changes to ${unique.map(key => color.name(key)).join(', ')}, so no new release was created.`
  }

  const lines: string[] = []
  for (const key of unique) {
    const was = configValue(before, key)
    const now = configValue(after, key)
    if (was === now) {
      if (now !== undefined) lines.push(`  ${key}=${quote(now)}`)
      continue
    }

    if (was !== undefined) lines.push(color.red(`- ${key}=${quote(was)}`))
    if (now !== undefined) lines.push(color.green(`+ ${key}=${quote(now)}`))
  }

  return [hux.styledHeader(header(releases)), ...lines, '', restartNote(releases)].join('\n')
}
