import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import * as color from '@heroku/heroku-cli-util/color'

import Git from '../../lib/git/git.js'

export default class Login extends Command {
  static aliases = ['login']
  static description = 'login with your Heroku credentials'
  static examples = [
    '$ heroku login',
    '$ heroku login --authorization deploy-bot',
    '$ heroku login --template deploy -a my-app',
    '$ heroku login --scope app:selected.dynos.write,app:selected.logs.read --expires-in 3600',
  ]
  static flags = {
    app: flags.string({char: 'a', description: 'app to pre-select on the approval page (scoped login; repeatable)', exclusive: ['authorization'], multiple: true}),
    authorization: flags.string({description: 'log in as a child of a saved authorization (see authorizations:create --name); it has that authorization\'s scopes and apps, for no longer than its token', exclusive: ['scope', 'template', 'app', 'interactive']}),
    browser: flags.string({description: 'browser to open SSO with (example: "firefox", "safari")'}),
    device: flags.boolean({description: 'print the URL and code instead of opening a browser (scoped login)'}),
    'expires-in': flags.integer({char: 'e', description: 'duration of token in seconds (default 30 days; for a scoped login, up to the login limit, 8 hours by default)'}),
    interactive: flags.boolean({char: 'i', description: 'login with username/password', exclusive: ['scope', 'template', 'authorization']}),
    scope: flags.string({description: 'log in with only these granular scopes, comma-separated (example: app:selected.dynos.write,app:selected.logs.read)', exclusive: ['template', 'authorization']}),
    sso: flags.boolean({char: 's', description: 'login for enterprise users under SSO', hidden: true}),
    template: flags.string({description: 'log in with the scopes of a template: deploy, read-no-secrets, scale, everything', exclusive: ['scope', 'authorization']}),
  }

  async run() {
    const {flags} = await this.parse(Login)
    const scope = flags.scope?.split(/[\s,]+/).filter(Boolean)
    const scoped = Boolean(scope?.length || flags.template || flags.authorization)
    if (!scoped && (flags.app || flags.device)) this.error('--app and --device need --scope, --template or --authorization')
    let method: 'device' | 'interactive' | undefined
    if (flags.interactive) method = 'interactive'
    if (scoped) method = 'device'
    await this.heroku.login({
      apps: flags.app,
      authorization: flags.authorization,
      browser: flags.browser,
      device: flags.device,
      expiresIn: flags['expires-in'],
      method,
      scope,
      template: flags.template,
    })
    if (scoped) {
      // A scoped token can't read /account (the email needs `identity`): the approval page showed the account
      this.log(flags.authorization
        ? `Logged in as ${flags.authorization}. Run heroku whoami to see what it can do.`
        : 'Logged in with a scoped token. Run heroku whoami to see what it can do.')
    } else {
      const {body: account} = await this.heroku.get<Heroku.Account>('/account', {retryAuth: false})
      this.log(`Logged in as ${color.user(account.email!)}`)
    }

    const git = new Git()
    try {
      await git.configureCredentialHelper()
      await git.eraseCredentials()
    } catch {
      // ignore
    }

    await this.config.runHook('recache', {type: 'login'})
  }
}
