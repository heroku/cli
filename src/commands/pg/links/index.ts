import {Command, flags} from '@heroku-cli/command'
import {color, hux, utils} from '@heroku/heroku-cli-util'
import {Args} from '@oclif/core'

import type {Link} from '../../../lib/pg/types.js'

import {nls} from '../../../nls.js'

export default class Index extends Command {
  static args = {
    database: Args.string({description: `${nls('pg:database:arg:description')} ${nls('pg:database:arg:description:default:suffix')}`}),
  }
  static description = 'lists all databases and information on link'
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }
  static topic = 'pg'

  public async run(): Promise<void> {
    const {args, flags} = await this.parse(Index)
    const {app} = flags
    const {database} = args
    type all = typeof utils.pg.DatabaseResolver.prototype.getAllLegacyDatabases

    let dbs: Array<(Awaited<ReturnType<all>>)[number] & {links?: Link[]}>
    if (database) {
      const dbResolver = new utils.pg.DatabaseResolver(this.heroku)
      const {addon} = await dbResolver.getAttachment(app, database)
      if (utils.pg.isAdvancedDatabase(addon))
        throw new Error(`pg:links isn't available for Advanced-tier databases.\nUse ${color.code(`heroku data:pg:links ${addon.name} -a ${app}`)} instead.`)
      dbs = [addon]
    } else {
      const dbResolver = new utils.pg.DatabaseResolver(this.heroku)
      dbs = await dbResolver.getAllLegacyDatabases(app)
    }

    if (dbs.length === 0)
      throw new Error(`No databases on ${color.app(app)}`)
    dbs = await Promise.all(dbs.map(async db => {
      const {body: links} = await this.heroku.get<Link[]>(`/client/v11/databases/${db.id}/links`, {hostname: utils.pg.host()})
      db.links = links
      return db
    }))
    let once: boolean = false
    for (const db of dbs) {
      if (once)
        this.log()
      else
        once = true
      hux.styledHeader(color.datastore(db.name))
      // This doesn't exist according to Shogun's link serializer. May it be that the original idea was to use Promise.allSettled
      // and capture here and show only the error message if an error was returned for some database? Currently a CLI error is
      // thrown instead, because Promise.all will reject if any of the promises reject and there's no catch block for that.
      // if (db.links?.message)
      //   return this.log(db.links.message)
      if (db.links?.length === 0) {
        this.log('No data sources are linked into this database')
        continue
      }

      db.links?.forEach((link: Link) => {
        this.log(` * ${color.name(link.name)}`)
        const remoteAttachmentName = link.remote?.attachment_name || ''
        const remoteName = link.remote?.name || ''
        const remoteLinkText = `${color.name(remoteAttachmentName)} (${color.datastore(remoteName)})`
        hux.styledObject({
          created_at: link.created_at,
          remote: remoteLinkText,
        })
      })
    }
  }
}
