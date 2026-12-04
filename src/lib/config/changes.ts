import type {HerokuSDK} from '@heroku/sdk'
import type {ConfigVar, Release} from '@heroku/types/3.sdk'

import {color, hux} from '@heroku/heroku-cli-util'

import {quote} from './quote.js'

type Platform = HerokuSDK['platform']

/** The app's newest release. After a config update that changed a value, that's the release the update created. */
export async function latestRelease(platform: Platform, app: string): Promise<Release> {
  const releases = await platform
    .withHeaders({Range: 'version ..; order=desc,max=1'})
    .release.list(app)
  return releases[0]
}

/**
 * The keys whose values differ between `before` and `after`. The platform creates a release only when
 * an update changes a value: setting a var to the value it already has, or unsetting one that isn't
 * set, creates none.
 */
export function changedKeys(keys: string[], before: ConfigVar, after: ConfigVar): string[] {
  return keys.filter(key => before[key] !== after[key])
}

/** The spinner's closing text: the release the update created, or the current one when it changed nothing. */
export function releaseStatus(release: Release, changed: boolean): string {
  const version = color.name(`v${release.version}`)
  return changed ? `done, ${version}` : `done, no changes (still ${version})`
}

/**
 * When the new values take effect. Dynos read config vars when they start, so running dynos keep the
 * previous release's values until the platform restarts them on the new one, which it does
 * automatically: right away, or once the release phase succeeds if the app has one (the release is
 * `pending` until then).
 */
export function restartNote(release: Release): string {
  const from = color.name(`v${release.version - 1}`)
  const to = color.name(`v${release.version}`)
  if (release.status === 'pending') {
    return `Running dynos keep the ${from} values until ${to}'s release phase succeeds and they restart on ${to}.`
  }

  return `Running dynos keep the ${from} values until they restart on ${to}, which happens automatically.`
}

/**
 * The changes an update made to `keys`, as diff lines under a header naming the release before and
 * the release the update created: `- KEY=old` in red, `+ KEY=new` in green, and `  KEY=value` for a key
 * left unchanged. Values are quoted as `config --shell` and `config:edit` quote them, so a multi-line
 * value stays on one line. A closing line says when the new values take effect.
 */
export function formatConfigChanges(keys: string[], before: ConfigVar, after: ConfigVar, release: Release): string {
  const unique = [...new Set(keys)]
  if (changedKeys(unique, before, after).length === 0) {
    return `No changes to ${unique.map(key => color.name(key)).join(', ')}, so no new release was created.`
  }

  const lines: string[] = []
  for (const key of unique) {
    const was = before[key]
    const now = after[key]
    if (was === now) {
      if (now !== undefined) lines.push(`  ${key}=${quote(now)}`)
      continue
    }

    if (was !== undefined) lines.push(color.red(`- ${key}=${quote(was)}`))
    if (now !== undefined) lines.push(color.green(`+ ${key}=${quote(now)}`))
  }

  const from = color.name(`v${release.version - 1}`)
  const to = color.name(`v${release.version}`)
  return [hux.styledHeader(`Changes from ${from} to ${to}`), ...lines, '', restartNote(release)].join('\n')
}
