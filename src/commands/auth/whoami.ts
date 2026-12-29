import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {hux} from '@heroku/heroku-cli-util'

import {isInsufficientScope} from '../../lib/utils/insufficient-scope.js'

interface Grant {
  apps?: Array<{id: string; name: string}> | null
  label: string
  scope: string
  team?: null | {id: string; name: string}
}

// The body of GET /oauth/authorizations/current
interface CurrentAuthorization {
  [key: string]: unknown
  description?: null | string
  expires_at?: null | string
  grants?: Grant[]
  parent?: null | {id?: string; name?: null | string}
  scope?: string[]
}

export function formatExpiry(expiresAt: null | string | undefined, now = Date.now()): string {
  if (!expiresAt) return 'does not expire'
  const minutes = Math.floor((Date.parse(expiresAt) - now) / 60_000)
  if (Number.isNaN(minutes)) return 'does not expire'
  if (minutes <= 0) return 'expired'
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `expires in ${days}d ${hours}h`
  if (hours > 0) return `expires in ${hours}h ${minutes % 60}m`
  return `expires in ${minutes}m`
}

// "my-app: Dynos: write, Logs: read", one line per app (or team), in the order first granted
export function summarize(current: CurrentAuthorization): string[] {
  const parent = current.parent?.name
  // api ends a named login's description with "(<name>)", for lists that show no parent; "from <name>" says it once
  const suffix = parent ? ` (${parent})` : ''
  const description = suffix && current.description?.endsWith(suffix)
    ? current.description.slice(0, -suffix.length)
    : current.description
  const name = description ? ` "${description}"` : ''
  const from = parent ? `, from ${parent}` : ''
  const lines = [`Scoped token${name}, ${formatExpiry(current.expires_at)}${from}`]
  const byTarget = new Map<string, string[]>()
  const add = (target: string, label: string) => {
    const labels = byTarget.get(target) ?? []
    if (!labels.includes(label)) labels.push(label)
    byTarget.set(target, labels)
  }

  for (const grant of current.grants ?? []) {
    if (grant.team) add(`team ${grant.team.name}`, grant.label)
    else if (grant.apps) for (const app of grant.apps) add(app.name, grant.label)
    else add('every app', grant.label)
  }

  for (const [target, labels] of byTarget) lines.push(`  ${target}: ${labels.join(', ')}`)
  return lines
}

export default class AuthWhoami extends Command {
  static aliases = ['whoami']
  static baseFlags = Command.baseFlagsWithoutPrompt()
  static description = 'display the current logged in user'
  static flags = {
    json: flags.boolean({description: 'output in json format'}),
  }
  static promptFlagActive = false

  notloggedin() {
    this.error('not logged in', {exit: 100})
  }

  async run() {
    const {flags} = await this.parse(AuthWhoami)
    if (process.env.HEROKU_API_KEY !== undefined) this.warn('HEROKU_API_KEY is set')
    if (!this.heroku.auth) this.notloggedin()

    // Older api, or a flag off: any failure means today's behavior.
    const current = await this.currentAuthorization()
    const scoped = Boolean(current?.grants?.length)
    // Granular scopes (app:, team:) don't read /account; identity and static scopes do.
    const canReadAccount = !scoped || (current?.scope ?? []).some(s => !/^(app|team):/.test(s))

    let email: string | undefined
    if (canReadAccount) {
      try {
        const {body: account} = await this.heroku.get<Heroku.Account>('/account', {retryAuth: false})
        email = account.email
      } catch (error: any) {
        if (error.statusCode === 401 || error.http?.statusCode === 401) this.notloggedin()
        if (!scoped || !isInsufficientScope(error)) throw error
      }
    }

    if (flags.json && current) {
      hux.styledJSON(email ? {...current, email} : current)
    } else if (flags.json) {
      hux.styledJSON({email})
    } else {
      if (email) this.log(email)
      if (current && scoped) for (const line of summarize(current)) this.logToStderr(line)
    }
  }

  private async currentAuthorization(): Promise<CurrentAuthorization | undefined> {
    try {
      const {body} = await this.heroku.get<CurrentAuthorization>('/oauth/authorizations/current', {retryAuth: false})
      return body
    } catch {
      return undefined
    }
  }
}
