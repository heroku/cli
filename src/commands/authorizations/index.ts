import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {color, hux} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core/ux'

import {SDK_HEADER} from '../../lib/api.js'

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
      // Newer api: a saved authorization may have a name. The column appears only when one does, so output
      // against an older api (or with no names) is unchanged.
      const named = authorizations.some((v: any) => v.name)
      hux.table(authorizations, {
        Description: {get: (v: any) => color.name(v.description)},
        ID: {get: (v: any) => v.id},
        ...(named ? {Name: {get: (v: any) => v.name ?? ''}} : {}),
        Scope: {get: (v: any) => v.scope.join(',')},
      }, {sort: 'Description'})
    }
  }
}
