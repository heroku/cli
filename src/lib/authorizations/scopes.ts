import type {APIClient} from '@heroku-cli/command'

import {LOGIN_TEMPLATES, templateScopes} from '@heroku-cli/command/lib/login-templates.js'
import * as Heroku from '@heroku-cli/schema'
import {Errors} from '@oclif/core'

const SELECTED = 'app:selected'

// The scopes for --scope or --template, over the apps in --app (authorizations:create and agent)
export function scopeFrom(scopeFlag?: string, template?: string, apps?: string[]): string[] | undefined {
  let scope = scopeFlag ? scopeFlag.split(',') : undefined
  if (template) {
    scope = templateScopes(template)
    if (!scope) Errors.error(`Unknown template "${template}". Templates: ${LOGIN_TEMPLATES.join(', ')}`)
    if (!apps?.length) Errors.error('--template needs --app: a template\'s scopes are over the apps you name')
  }

  if (apps?.length && !scope?.some(s => s.startsWith(SELECTED))) {
    Errors.error(`--app needs --template or a granular --scope (${SELECTED}.…)`)
  }

  return scope
}

// api takes the apps' ids
export async function appIds(heroku: APIClient, names?: string[]): Promise<string[] | undefined> {
  if (!names?.length) return undefined
  return Promise.all(names.map(async name => {
    const {body} = await heroku.get<Heroku.App>(`/apps/${encodeURIComponent(name)}`)
    return body.id!
  }))
}
