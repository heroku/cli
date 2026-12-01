import {Command, flags} from '@heroku-cli/command'
import {hux} from '@heroku/heroku-cli-util'
import * as color from '@heroku/heroku-cli-util/color'
import {HTTP} from '@heroku/http-call'
import {addOnAttachmentExtensions, addOnExtensions} from '@heroku/sdk/extensions/platform'
import {AddonAttachmentAmbiguousError, AddonAttachmentNotFoundError, type ResolvedAddOnAttachment} from '@heroku/sdk/resources/platform/add-on-attachment'
import {Args} from '@oclif/core'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import tsheredoc from 'tsheredoc'

import {isNotFound} from '../../lib/addons/addons-wait.js'
import {createSDK} from '../../lib/sdk.js'
const heredoc = tsheredoc

export interface AddonSso {
  /**
   * URL of the SSO request
   */
  action: string
  /**
   * SSO request method
   */
  method:
    | 'get'
    | 'post'
  /**
   * SSO params for POST request
   */
  params?: SsoParams
}

export interface SsoParams {
  /**
   * billing app name
   */
  app: string
  /**
   * context app name
   */
  context_app: string
  /**
   * user email address
   */
  email: string
  /**
   * Provider ID (deprecated)
   */
  id: string
  /**
   * Navigation metadata (deprecated)
   */
  'nav-data': string
  /**
   * Add-on resource ID
   */
  resource_id: string
  /**
   * SSO v3 token
   */
  resource_token: string
  /**
   * SSO request timestamp
   */
  timestamp: string
  /**
   * SSO v1 token (deprecated)
   */
  token: string
  /**
   * user ID
   */
  user_id: string
}

export default class Open extends Command {
  public static args = {
    addon: Args.string({description: 'unique identifier or globally unique name of the add-on', required: true}),
  }
  public static description = 'open an add-on\'s dashboard in your browser'
  public static enableJsonFlag = true
  public static flags = {
    app: flags.app(),
    remote: flags.remote(),
    'show-url': flags.boolean({description: 'show URL, do not open browser'}),
  }
  public static topic = 'addons'

  public async run(): Promise<void | {url: string}> {
    const {args: {addon}, flags} = await this.parse(Open)
    const {app} = flags

    if (process.env.HEROKU_SUDO) {
      // The sudo SSO response carries single-use login tokens, so it has no URL that is safe to print.
      if (this.jsonEnabled()) throw new Error('addons:open doesn\'t support --json when HEROKU_SUDO is set.')
      return this.sudo(app, addon)
    }

    const {platform} = createSDK(this.heroku, {extensions: [addOnAttachmentExtensions, addOnExtensions]})

    let attachment: null | ResolvedAddOnAttachment = null
    try {
      attachment = await platform.addOnAttachment.resolve(app, addon)
    } catch (error) {
      // Swallow not-found and ambiguous matches so we fall through to a
      // direct add-on resolve. `addOnAttachment.resolve` throws
      // `AddonAttachmentNotFoundError` when no attachment matches and
      // `AddonAttachmentAmbiguousError` when more than one does, and the
      // underlying resolution can surface other 404s; rethrow anything else.
      if (
        !(error instanceof AddonAttachmentNotFoundError)
        && !(error instanceof AddonAttachmentAmbiguousError)
        && !isNotFound(error)
      ) {
        throw error
      }
    }

    let webUrl: string
    if (attachment?.web_url) {
      // Context-scoped URL: the dashboard for this add-on *from this app*
      // (differs from the add-on's own billing-app `web_url`).
      webUrl = attachment.web_url
    } else {
      // No attachment (app-less invocation or a bare add-on identity), or an
      // add-on with no web dashboard: fall back to resolving the add-on for
      // its own (billing-app) web_url.
      const resolvedAddon = await platform.addOn.resolve(addon, {appIdentity: app})
      // `web_url` is nullable: not every add-on provides a dashboard.
      if (!resolvedAddon.web_url) {
        throw new Error(`${color.addon(resolvedAddon.name ?? addon)} doesn't have a web dashboard.`)
      }

      webUrl = resolvedAddon.web_url
    }

    if (this.jsonEnabled()) return {url: webUrl}

    if (flags['show-url']) {
      this.log(webUrl)
      return {url: webUrl}
    }

    if (!await hux.openUrl(webUrl, {prompt: false})) this.exit(1)

    return {url: webUrl}
  }

  private async sudo(app: string, addon: string): Promise<void> {
    const sso: HTTP<AddonSso> = await this.heroku.request(`/apps/${app}/addons/${addon}/sso`, {
      headers: {
        Accept: 'application/vnd.heroku+json; version=3.sdk',
      },
      method: 'GET',
    })
    const {action, method} = sso.body
    if (method === 'get') {
      if (!await hux.openUrl(action, {prompt: false})) this.exit(1)
    } else {
      const ssoPath = await this.writeSudoTemplate(app, addon, sso.body)
      if (!await hux.openUrl(`file://${ssoPath}`, {prompt: false})) this.exit(1)
    }
  }

  private async writeSudoTemplate(app: string, addon: string, sso:AddonSso): Promise<string> {
    const ssoPath = path.join(os.tmpdir(), 'heroku-sso.html')
    const html = heredoc`
      <!DOCTYPE HTML>
      <html lang="en">
        <head>
          <meta charset="utf-8">
          <title>Heroku Add-ons SSO</title>
        </head>
        <body>
          <h3>Opening ${addon}${app ? ` on ${app}` : ''}...</h3>
          <form method="POST" action="${sso.action}">
          </form>
          <script>
            document.addEventListener('DOMContentLoaded', function() {
              var params = ${JSON.stringify(sso.params)}
              var form = document.forms[0]
              Object.keys(params).forEach(function(key) {
                var input = document.createElement('input')
                input.type = 'hidden'
                input.name = key
                input.value = params[key]
                form.appendChild(input)
              })
              form.submit()
            })
          </script>
        </body>
      </html>
    `

    await fs.writeFile(ssoPath, html)
    return ssoPath
  }
}
