import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {color, hux} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core/ux'
import {addSeconds, formatDistanceToNow} from 'date-fns'

import {SDK_HEADER} from '../../lib/api.js'

// Authorizations owned by an OAuth client come back without an access token, so they have no expiry to show.
function renderExpiry(auth: Heroku.OAuthAuthorization): string {
  const expiresIn = auth.access_token?.expires_in
  return expiresIn ? `in ${formatDistanceToNow(addSeconds(new Date(), expiresIn))}` : ''
}

export default class AuthorizationsIndex extends Command {
  static description = 'list OAuth authorizations'
  static examples = [
    color.command('heroku authorizations'),
  ]
  static flags = {
    json: flags.boolean({char: 'j', description: 'output in json format'}),
    team: flags.team({description: 'team to list OAuth authorizations for'}),
  }

  async run() {
    const {flags} = await this.parse(AuthorizationsIndex)

    const endpoint = flags.team
      ? `/teams/${encodeURIComponent(flags.team)}/oauth/authorizations`
      : '/oauth/authorizations'
    const {body: authorizations} = await this.heroku.get<Array<Heroku.OAuthAuthorization>>(
      endpoint,
      flags.team ? {headers: {Accept: SDK_HEADER}} : {},
    )

    if (flags.json) {
      hux.styledJSON(authorizations.sort((a, b) => a.description.localeCompare(b.description)))
    } else if (authorizations.length === 0) {
      ux.stdout('No OAuth authorizations.')
    } else {
      /* eslint-disable perfectionist/sort-objects */
      hux.table(authorizations, {
        Description: {get: (v: any) => color.name(v.description)},
        ID: {get: (v: any) => v.id},
        Scope: {get: (v: any) => v.scope.join(',')},
        Expires: {get: (v: Heroku.OAuthAuthorization) => renderExpiry(v)},
      }, {sort: 'Description'})
      /* eslint-enable perfectionist/sort-objects */
    }
  }
}
