import {Command, flags} from '@heroku-cli/command'
import {HerokuAPIError} from '@heroku-cli/command/lib/api-client.js'
import {ScopeCompletion} from '@heroku-cli/command/lib/completions.js'
import {LOGIN_TEMPLATES, templateScopes} from '@heroku-cli/command/lib/login-templates.js'
import * as Heroku from '@heroku-cli/schema'
import {hux} from '@heroku/heroku-cli-util'
import * as color from '@heroku/heroku-cli-util/color'
import {ux} from '@oclif/core/ux'

import {SDK_HEADER} from '../../lib/api.js'
import {display} from '../../lib/authorizations/authorizations.js'

const SELECTED = 'app:selected'

export default class AuthorizationsCreate extends Command {
  static description = `create a new OAuth authorization
A token can be limited to apps: use --template (or a granular --scope) with --app.`
  static examples = [
    color.command('heroku authorizations:create --template deploy --app my-app --expires-in 2592000 --description "CI deploy"'),
    color.command('heroku authorizations:create --scope app:selected.logs.read --app my-app --app my-other-app'),
    color.command('heroku authorizations:create --description "For use with Anvil"'),
  ]
  static flags = {
    app: flags.string({char: 'a', description: 'limit the token to this app (repeatable); needs --template or a granular --scope', multiple: true}),
    description: flags.string({char: 'd', description: 'set a custom authorization'}),
    'expires-in': flags.string({char: 'e', description: 'set expiration in seconds (default no expiration)'}),
    json: flags.boolean({char: 'j', description: 'output in json format'}),
    name: flags.string({description: 'name the authorization so `heroku login --authorization <name>` can log in from it (lowercase letters, digits and -, up to 40)'}),
    scope: flags.string({
      char: 's',
      completion: ScopeCompletion,
      description: 'set custom OAuth scopes, comma-separated: global, read, write… or granular, over the apps in --app (example: app:selected.dynos.write,app:selected.logs.read)',
      exclusive: ['template'],
    }),
    short: flags.boolean({char: 'S', description: 'only output token'}),
    team: flags.team({description: 'team to create OAuth authorization on'}),
    template: flags.string({description: `the scopes of a template, over the apps in --app: ${LOGIN_TEMPLATES.join(', ')}`, exclusive: ['scope']}),
  }

  async run(): Promise<void> {
    const {flags} = await this.parse(AuthorizationsCreate)

    const scope = this.scopeFrom(flags.scope, flags.template, flags.app)
    const apps = await this.appIds(flags.app)

    ux.action.start('Creating OAuth Authorization')

    const endpoint = flags.team
      ? `/teams/${encodeURIComponent(flags.team)}/oauth/authorizations`
      : '/oauth/authorizations'

    let auth: Heroku.OAuthAuthorization
    try {
      ({body: auth} = await this.heroku.post<Heroku.OAuthAuthorization>(endpoint, {
        body: {
          apps,
          description: flags.description,
          expires_in: flags['expires-in'],
          name: flags.name,
          scope,
        },
        ...(flags.team ? {headers: {Accept: SDK_HEADER}} : {}),
      }))
    } catch (error) {
      // E14: agents with a scoped token read this refusal as "Heroku tokens can't be limited to one app"
      if (error instanceof HerokuAPIError && error.body.id === 'insufficient_scope') {
        ux.action.stop('!')
        this.error(`${error.message}\n${narrowWay(flags.template, flags.app)}`)
      }

      throw error
    }

    ux.action.stop()

    if (flags.short) {
      ux.stdout(auth.access_token && auth.access_token.token)
    } else if (flags.json) {
      hux.styledJSON(auth)
    } else {
      display(auth)
    }
  }

  // api takes the apps' ids
  private async appIds(names?: string[]): Promise<string[] | undefined> {
    if (!names?.length) return undefined
    return Promise.all(names.map(async name => {
      const {body} = await this.heroku.get<Heroku.App>(`/apps/${encodeURIComponent(name)}`)
      return body.id!
    }))
  }

  private scopeFrom(scopeFlag?: string, template?: string, apps?: string[]): string[] | undefined {
    let scope = scopeFlag ? scopeFlag.split(',') : undefined
    if (template) {
      scope = templateScopes(template)
      if (!scope) this.error(`Unknown template "${template}". Templates: ${LOGIN_TEMPLATES.join(', ')}`)
      if (!apps?.length) this.error('--template needs --app: a template\'s scopes are over the apps you name')
    }

    if (apps?.length && !scope?.some(s => s.startsWith(SELECTED))) {
      this.error(`--app needs --template or a granular --scope (${SELECTED}.…)`)
    }

    return scope
  }
}

// The line a refused mint gets: who can make a token limited to an app, and how
function narrowWay(template?: string, apps?: string[]): string {
  const appFlags = apps?.length ? apps.map(a => `--app ${a}`).join(' ') : '--app <app>'
  return [
    'A token limited to one app can be made by a person logged in with their own account:',
    `  heroku authorizations:create --template ${template ?? 'deploy'} ${appFlags} --expires-in <seconds>`,
  ].join('\n')
}
