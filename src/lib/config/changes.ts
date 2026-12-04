import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {color, hux} from '@heroku/heroku-cli-util'

import {escapeControlCharacters} from './escape.js'
import {quote} from './quote.js'
import {configValue} from './values.js'

/**
 * The releases around a config update: the newest one before it, and the one it created. When the
 * update created a release, `after` is set only when it's the release right after `before`. If
 * another release landed in between, or `before` couldn't be read, the newest release may be someone
 * else's, so neither is set. When the update created none, `after` is the app's current release.
 */
export interface ConfigReleases {
  after?: Release
  before?: Release
}

/** The keys whose values differ between `before` and `after`. */
export function changedKeys(keys: string[], before: ConfigVar, after: ConfigVar): string[] {
  return keys.filter(key => configValue(before, key) !== configValue(after, key))
}

/**
 * Whether the update created a release. The platform creates one only when an update changes a
 * value: setting a var to the value it already has, or unsetting one that isn't set, creates none.
 * The values decide it, not the release versions, because anything else that lands while the
 * command runs (a deploy, another config change) also creates a release. The one case this gets
 * wrong is someone else changing the same key while the command runs, and the command setting it
 * back to the value it read.
 */
export function createdRelease(keys: string[], before: ConfigVar, after: ConfigVar): boolean {
  return changedKeys(keys, before, after).length > 0
}

/**
 * The {@link ConfigReleases} for an update, from the newest release read before it and the newest
 * read after it, either undefined if it couldn't be read.
 */
export function configReleases(before: Release | undefined, after: Release | undefined, created: boolean): ConfigReleases {
  if (!created) return {after, before}
  if (!after) return {before}
  if (before && after.version === before.version + 1) return {after, before}
  return {}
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
  return before && after ? `Changes from ${version(before)} to ${version(after)}` : 'Changes'
}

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

/**
 * Whether `config:set` and `config:unset` show values: when the output is a terminal, or when asked
 * to with `--show-values`. Otherwise they show only the names, because their output usually ends up
 * in CI logs and agent transcripts, and config vars are often secrets.
 */
export function showValues(requested: boolean): boolean {
  return requested || Boolean(process.stdout.isTTY)
}

/** The note printed in place of the values when {@link showValues} is false. */
export const HIDDEN_VALUES_NOTE = "Values aren't shown because the output isn't a terminal. Use --show-values to show them."

function line(key: string, value: string | undefined): string {
  return escapeControlCharacters(value === undefined ? key : `${key}=${quote(value)}`)
}

/**
 * The changes an update made to `keys`, as diff lines under a header naming the releases before and
 * after it: `- KEY=old` in red, `+ KEY=new` in green, and `  KEY=value` for a key left unchanged.
 * Values are quoted as `config --shell` and `config:edit` quote them, so a multi-line value stays on
 * one line, and control characters are escaped (see {@link escapeControlCharacters}). Without
 * `showValues`, the lines have only the names (`- KEY`, `+ KEY`) and a note says why. A closing line
 * says when the new values take effect.
 */
export function formatConfigChanges(
  {after, before, created, keys, releases}: ConfigChange,
  {showValues}: {showValues: boolean},
): string {
  const unique = [...new Set(keys)]
  if (!created) {
    return `No changes to ${unique.map(key => color.name(key)).join(', ')}, so no new release was created.`
  }

  const lines: string[] = []
  for (const key of unique) {
    const was = configValue(before, key)
    const now = configValue(after, key)
    if (was === now) {
      if (now !== undefined) lines.push(`  ${line(key, showValues ? now : undefined)}`)
      continue
    }

    if (was !== undefined) lines.push(color.red(`- ${line(key, showValues ? was : undefined)}`))
    if (now !== undefined) lines.push(color.green(`+ ${line(key, showValues ? now : undefined)}`))
  }

  const notes = showValues ? [restartNote(releases)] : [HIDDEN_VALUES_NOTE, restartNote(releases)]
  return [hux.styledHeader(header(releases)), ...lines, '', ...notes].join('\n')
}
