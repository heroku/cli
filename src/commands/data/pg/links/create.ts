import {flags as Flags} from '@heroku-cli/command'
import {color} from '@heroku/heroku-cli-util'
import {isAdvancedDatabase} from '@heroku/heroku-cli-util/utils'
import {Args, ux} from '@oclif/core'

import type {Link} from '../../../../lib/data/types.js'

import {addonResolver} from '../../../../lib/addons/resolve.js'
import BaseCommand from '../../../../lib/data/base-command.js'
import {getAdvancedAttachment, supportsLegacyLinks} from '../../../../lib/pg/util.js'

export default class DataPgLinksCreate extends BaseCommand {
  static args = {
    database: Args.string({
      description: 'database attachment name or related config var on an app',
      required: true,
    }),
  }
  static description = 'create a link between Advanced-tier data stores'
  static examples = [
    '<%= config.bin %> <%= command.id %> HEROKU_POSTGRESQL_RED --target HEROKU_POSTGRESQL_CERULEAN --as example_link_name --app example-app',
  ]
  static flags = {
    app: Flags.app({required: true}),
    as: Flags.string({description: 'name for Data Link'}),
    remote: Flags.remote(),
    target: Flags.string({
      description: 'database to link to: database name, database attachment name, or related config var on an app. To link to another app\'s database, prepend the app name with `APP_NAME::`',
      required: true,
    }),
  }

  public async run(): Promise<void> {
    const {args, flags} = await this.parse(DataPgLinksCreate)
    const {app, as, target: targetName} = flags

    const target = await addonResolver(this.heroku, app, targetName)
    // The legacy command only works when it supports the remote too.
    const {addon: database} = await getAdvancedAttachment(this.heroku, app, args.database, 'create', addon =>
      supportsLegacyLinks(target as any) ? `heroku pg:links:create ${targetName} ${addon.name} -a ${app}` : undefined)

    if (!isAdvancedDatabase(target as any)) {
      ux.error(`You can only create Data Links to Advanced-tier Postgres databases. ${color.datastore(target.name)} isn't an Advanced-tier Postgres database.`)
    }

    try {
      ux.action.start(`Adding link from ${color.datastore(target.name)} to ${color.datastore(database.name)}`)
      const {body: link} = await this.dataApi.post<Link>(`/data/postgres/v1/${database.id}/links`, {
        body: {
          as,
          target: target.id,
        },
      })
      ux.action.stop(`done, ${color.name(link.name)}`)
    } catch (error) {
      ux.action.stop(color.red('!'))
      throw error
    }
  }
}
