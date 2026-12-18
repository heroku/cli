/* eslint-disable no-await-in-loop */
import type {DatabaseDescribeResult} from '@heroku/sdk/resources/data/database'

import {flags as Flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {
  color, hux, utils,
} from '@heroku/heroku-cli-util'
import {NotFoundError} from '@heroku/heroku-fetch'
import {
  type Migration, type MigrationSource, type MigrationTarget, postgresMigrationExtensions,
} from '@heroku/sdk/extensions/data'
import {ux} from '@oclif/core'
import inquirer, {DistinctChoice, ListChoiceMap} from 'inquirer'
import tsheredoc from 'tsheredoc'

import createAddon from '../../../lib/addons/create-addon.js'
import BaseCommand from '../../../lib/data/base-command.js'
import PoolConfig from '../../../lib/data/pool-config.js'
import {ExtendedPostgresLevelInfo} from '../../../lib/data/types.js'
import {fetchLevelsAndPricing, renderTimestamp} from '../../../lib/data/utils.js'
import {createSDK} from '../../../lib/sdk.js'
import {huxTableNoWrapOptions} from '../../../lib/utils/table-utils.js'

const heredoc = tsheredoc

const {prompt, Separator} = inquirer

type Data = ReturnType<typeof createSDK<readonly [typeof postgresMigrationExtensions]>>['data']
type DropFirst<T extends unknown[]> = T extends [unknown, ...infer R] ? R : never
// TODO: The Data API returns these migration fields and the `cancelling` status,
// but the generated @heroku/types `Migration` doesn't include them yet. Drop this
// once the SDK's `Migration` type does.
type ConfiguredMigration = Omit<Migration, 'status'> & {
  can_cancel: boolean
  can_start: boolean
  cancel_disabled_reason: null | string
  created_at: string
  migration_strategy: null | string
  start_disabled_reason: null | string
  status: 'cancelling' | Migration['status']
}
// hux.table requires its row type to extend `Record<string, unknown>`, which the
// migration type doesn't satisfy on its own; intersect to pass it.
type MigrationRow = ConfiguredMigration & Record<string, unknown>
type Source = MigrationSource & {following?: string, status?: string, version?: string}

// Labels for the transfer strategies a migration can use
const migrationMethodLabels: Partial<Record<string, string>> = {
  dms_assess_only: 'Assessment',
  dms_migrate: 'Snapshot',
  dms_migrate_cdc: 'Streaming',
  dump_restore: 'Snapshot',
  pgcopydb_migrate: 'Snapshot',
}

export default class DataPgMigrate extends BaseCommand {
  static description = 'migrate an existing classic Postgres database to an Advanced database'
  static flags = {
    app: Flags.app({required: true}),
    method: Flags.string({
      hidden: true,
      options: ['snapshot'],
    }),
    'no-wrap': Flags.noWrap(),
    remote: Flags.remote(),
  }
  private advancedDatabases: MigrationTarget[] = []
  private appName: string | undefined
  private classicDatabases: Source[] = []
  private extendedLevelsInfo: ExtendedPostgresLevelInfo[] | undefined
  private methodProvidedViaFlag = false
  private migrationTargets: ConfiguredMigration[] = []
  private noWrap = false
  private selectedMigrationMethod?: 'full-load'

  public async createAddon(...args: DropFirst<Parameters<typeof createAddon>>): Promise<Heroku.AddOn> {
    return createAddon(this.heroku, ...args)
  }

  public async prompt<T extends inquirer.Answers>(...args: Parameters<typeof inquirer.prompt<T>>): Promise<T> {
    return prompt<T>(...args)
  }

  public async run(): Promise<void> {
    const {flags} = await this.parse(DataPgMigrate)
    const {app, method} = flags
    this.appName = app
    this.noWrap = flags['no-wrap']

    const {data} = createSDK(this.heroku, {extensions: [postgresMigrationExtensions]})

    // If --method flag is provided, convert and store, and record that the method
    // came from the flag so the interactive selection step is skipped throughout.
    if (method !== undefined) {
      this.methodProvidedViaFlag = true
      this.selectedMigrationMethod = 'full-load'
    }

    ux.stdout(heredoc`

      Migrate existing classic Heroku Postgres databases to Advanced databases
      ${color.gray('Press Ctrl+C to cancel')}
    `)

    let action: string | undefined
    do {
      action = await this.loopMainMenu(data, app)
      switch (action) {
        case '__configure_migration': {
          const migrationId = await this.configureMigration(data)
          if (migrationId) {
            await this.refreshDatabasesAndMigrations(data)
            await this.manageMigration(data, migrationId)
          }

          break
        }

        case '__exit': {
          break
        }

        case '__refresh': {
          break
        }

        default: {
          // Any other choice is the ID of a migration to manage
          await this.manageMigration(data, action)
        }
      }
    } while (action !== '__exit')
  }

  private configureDisabledReason(app: string): string {
    if (this.classicDatabases.length === 0) {
      return `no classic Postgres databases on ${color.app(app)}`
    }

    if (this.migratableDatabases().length === 0) {
      const unfollow = `run ${color.code('heroku pg:unfollow <database>')} first`
      return this.classicDatabases.length === 1
        ? `the classic Postgres database on ${color.app(app)} is a follower. Migrate its leader from the leader's app, or ${unfollow}`
        : `the classic Postgres databases on ${color.app(app)} are followers. Migrate their leaders from the leaders' apps, or ${unfollow}`
    }

    if (this.classicDatabases.some(db => db.following)) {
      return `the classic Postgres databases on ${color.app(app)} are followers or have an active migration`
    }

    return `all classic Postgres databases on ${color.app(app)} have an active migration`
  }

  // Returns the ID of the configured migration, or undefined if the user went back
  private async configureMigration(data: Data): Promise<string | undefined> {
    // When the method wasn't provided via the --method flag, clear any method
    // selected during a previous migration in this session so a stale value can
    // never reach the migration request if the interactive step is ever skipped.
    if (!this.methodProvidedViaFlag) {
      this.selectedMigrationMethod = undefined
    }

    let currentStep = '__select_source'
    let sourceDatabaseId: string | undefined
    let targetDatabaseId: string | undefined
    let targetDatabaseName: string | undefined
    let targetDatabaseVersion: string | undefined

    const confirmMigration = async (): Promise<string> => {
      ux.stdout(color.info(heredoc`

        By continuing, we prepare the necessary steps for the migration.
        Your source database is available while we prepare the migration.
        You'll receive an email when the preparation is complete or if there's an error.
        You have 24 hours to begin the migration after the preparation is complete.
        Preparing the migration deletes all the data on the destination database ${color.datastore(targetDatabaseName!)}.

      `))
      this.printVersionChangeWarning(this.classicDatabases.find(db => db.id === sourceDatabaseId)?.version, targetDatabaseVersion)
      const {action} = await this.prompt<{action: string}>({
        choices: [
          {name: 'Confirm', value: '__confirm'},
          {name: 'Go back', value: '__go_back'},
        ],
        message: 'Confirm migration configuration:',
        name: 'action',
        type: 'list',
      })
      return action
    }

    const selectMethod = async (): Promise<string> => {
      ux.stdout(color.info(heredoc`

        Migration Methods:
        · Snapshot: Copies the data from the source database to the destination database. Requires downtime on the source database depending on the size. Best for smaller databases or when a maintenance window is acceptable.

      `))

      const {method} = await this.prompt<{method: string}>({
        choices: [
          {name: 'Snapshot', value: '__snapshot'},
          new Separator(),
          {name: 'Go back', value: '__go_back'},
        ],
        message: 'Select the migration method:',
        name: 'method',
        type: 'list',
      })

      return method
    }

    const selectSource = async (): Promise<string> => {
      const choices: Array<DistinctChoice<{database: string}, ListChoiceMap<{database: string}>>> = []
      for (const database of this.classicDatabases) {
        const name = `${color.datastore(database.name)}${this.versionLabel(database.version)} `
          + `as ${database.attachmentNames.map(name => color.attachment(name)).join(', ')}`
        if (database.following) {
          choices.push({
            disabled: 'follower database, migrate its leader instead',
            name: color.gray(name),
            value: database.id,
          })
        } else if (this.migrationTargets.some(migration => migration.source_id === database.id && this.isActiveMigration(migration))) {
          choices.push({
            disabled: 'already a source database for an active migration',
            name: color.gray(name),
            value: database.id,
          })
        } else {
          choices.push({
            name,
            value: database.id,
          })
        }
      }

      choices.push(new Separator(), {name: 'Go back', value: '__go_back'})
      sourceDatabaseId = (await this.prompt<{database: string}>({
        choices,
        message: 'Select the source database:',
        name: 'database',
        type: 'list',
      })).database

      return sourceDatabaseId
    }

    const selectTarget = async (): Promise<string> => {
      const choices: Array<DistinctChoice<{database: string}, ListChoiceMap<{database: string}>>> = []
      for (const database of this.advancedDatabases) {
        const name = `${color.datastore(database.name)}${this.versionLabel(database.info?.version)} `
          + `as ${database.attachmentNames.map(name => color.attachment(name)).join(', ')}`
        if (this.migrationTargets.some(migration => migration.target_id === database.id && this.isActiveMigration(migration))) {
          choices.push({
            disabled: 'already a destination database for an active migration',
            name: color.gray(name),
            value: database.id,
          })
        } else if (database.info?.status === 'available' || database.info?.status === 'provisioning') {
          choices.push({
            name,
            value: database.id,
          })
        } else {
          choices.push({
            disabled: 'database isn\'t available',
            name: color.gray(name),
            value: database.id,
          })
        }
      }

      if (this.advancedDatabases.length === 0) {
        choices.push({
          disabled: true,
          name: color.gray(`No Heroku Postgres Advanced databases available for migration on ${color.app(this.appName!)}`),
          value: '__no_advanced_databases',
        })
      }

      choices.push(
        new Separator(),
        {name: 'Create a new Advanced database', value: '__create_database'},
        {name: 'Go back', value: '__go_back'},
      )
      targetDatabaseId = (await this.prompt<{database: string}>({
        choices,
        message: 'Select the destination database:',
        name: 'database',
        type: 'list',
      })).database
      const targetDatabase = this.advancedDatabases.find(db => db.id === targetDatabaseId)
      targetDatabaseName = targetDatabase?.name
      targetDatabaseVersion = targetDatabase?.info?.version

      return targetDatabaseId
    }

    while (currentStep !== '__exit') {
      switch (currentStep) {
        case '__confirm_migration': {
          const action = await confirmMigration()
          if (action === '__go_back') {
            currentStep = this.methodProvidedViaFlag ? '__select_target' : '__select_method'
          } else if (action === '__confirm') {
            ux.stdout('')
            return this.prepareMigration(data, sourceDatabaseId, targetDatabaseId, this.selectedMigrationMethod)
          }

          break
        }

        case '__select_method': {
          const method = await selectMethod()
          if (method === '__go_back') {
            currentStep = '__select_target'
          } else {
            this.selectedMigrationMethod = 'full-load'
            currentStep = '__confirm_migration'
          }

          break
        }

        case '__select_source': {
          const sourceDatabaseId = await selectSource()
          currentStep = sourceDatabaseId === '__go_back' ? '__exit' : '__select_target'

          break
        }

        case '__select_target': {
          await selectTarget()
          if (targetDatabaseId === '__go_back') {
            currentStep = '__select_source'
          } else if (targetDatabaseId === '__create_database') {
            const addon = await this.createTargetDatabase(sourceDatabaseId!)
            if (addon) {
              targetDatabaseId = addon.id!
              targetDatabaseName = addon.name
              currentStep = this.methodProvidedViaFlag ? '__confirm_migration' : '__select_method'
            } else {
              currentStep = '__select_target'
            }
          } else {
            currentStep = this.methodProvidedViaFlag ? '__confirm_migration' : '__select_method'
          }

          break
        }
      }
    }

    return undefined
  }

  // Returns whether the user confirmed the action
  private async confirmMigrationAction(data: Data, migration: ConfiguredMigration, migrationAction: 'cancel' | 'start'): Promise<boolean> {
    const sourceDatabase = this.classicDatabases.find(db => db.id === migration.source_id)
    const targetDatabase = this.advancedDatabases.find(db => db.id === migration.target_id)

    if (migrationAction === 'start') {
      ux.stdout(color.info(heredoc`

        Your database ${this.databaseName(sourceDatabase)} will be unavailable after starting the migration until the migration is complete.
        If there are any issues during the migration, we end the migration and make the source database available again.
        The database ${this.databaseName(sourceDatabase)} can be offline for several hours during the migration.
        You'll receive an email when the migration is complete.

      `))
      this.printVersionChangeWarning(sourceDatabase?.version, targetDatabase?.info?.version)
    } else {
      ux.stdout()
      if (migration.status === 'migrating') {
        ux.stdout(color.info(heredoc`
          Canceling stops the running migration and makes ${this.databaseName(sourceDatabase)} available again.
          You'll receive an email when ${this.databaseName(sourceDatabase)} is available.
        `.trimEnd()))
      }

      ux.stdout(color.info(heredoc`
        After canceling, you must create a new migration configuration and wait for the migration tooling to finish preparing to
        migrate ${this.databaseName(sourceDatabase)} again.

      `))
    }

    const {action} = await this.prompt<{action: string}>({
      choices: [
        {name: 'Confirm', value: '__confirm'},
        {name: 'Go back', value: '__go_back'},
      ],
      message: `Confirm to ${migrationAction} migration:`,
      name: 'action',
      type: 'list',
    })
    if (action === '__confirm') {
      ux.stdout()
      ux.action.start(`${migrationAction === 'start' ? 'Starting' : 'Canceling'} migration of ${this.databaseName(sourceDatabase)} `
        + `to ${this.databaseName(targetDatabase)}`)
      try {
        // TODO: The SDK's `abortBeforeRun` only cancels `ready` migrations, but the
        // API also cancels migrations that are being prepared or are running (see
        // `can_cancel`), so canceling calls the cancel route directly until it gates
        // on `can_cancel`.
        await (migrationAction === 'start'
          ? data.postgresMigration.startWhenReady(migration.target_id)
          : data.postgresMigration.cancel(migration.target_id))
        ux.action.stop()
      } catch (error) {
        ux.action.stop(color.red('!'))
        throw error
      }
    }

    return action === '__confirm'
  }

  private async createTargetDatabase(sourceDatabaseId: string): Promise<Heroku.AddOn | undefined> {
    let networking: string | undefined
    const sourceDatabase = this.classicDatabases.find(db => db.id === sourceDatabaseId)!
    if (sourceDatabase.plan.name.split(':')[1].startsWith('private')) {
      networking = 'private'
    } else if (sourceDatabase.plan.name.split(':')[1].startsWith('shield')) {
      networking = 'shield'
    }

    const plan = `advanced${networking ? `-${networking}` : ''}`
    const service = utils.pg.addonService()
    const servicePlan = `${service}:${plan}`
    const {extendedLevelsInfo} = await fetchLevelsAndPricing(plan, this.dataApi)
    this.extendedLevelsInfo = extendedLevelsInfo
    const poolConfig = new PoolConfig(this.extendedLevelsInfo!, 0)

    ux.stdout(heredoc`

      → Configure Leader Pool

    `)

    const {action, highAvailability, level: leaderLevel} = await poolConfig.leaderInteractiveConfig(true)

    if (action === '__go_back') {
      return undefined
    }

    // Database cluster provisioning (leader pool)
    const config: Record<string, boolean | string | undefined> = {
      'high-availability': highAvailability,
      level: leaderLevel,
    }
    const version = this.majorVersion(sourceDatabase.version)
    if (version) {
      config.version = version
    }

    let addon: Heroku.AddOn | undefined
    try {
      addon = await this.createAddon(sourceDatabase.app.name, servicePlan, undefined, false, {
        actionStartMessage: `Creating a ${color.info(leaderLevel!)} database on ${color.app(sourceDatabase.app.name)}`,
        actionStopMessage: 'done',
        config,
      })
    } catch (error) {
      ux.action.stop()
      throw error
    }

    return addon
  }

  // e.g. ⛁ postgresql-name (DATABASE_URL) - advanced-shield - Postgres 17.6 - Available
  private databaseDetails(database: undefined | {attachmentNames: string[], name: string, plan: {name: string}}, version?: string, status?: string): string {
    const attachments = database?.attachmentNames.map(name => color.attachment(name)).join(', ')
    return [
      this.databaseName(database) + (attachments ? ` (${attachments})` : ''),
      database?.plan.name.split(':', 2)[1],
      version && `Postgres ${version}`,
      status,
    ].filter(Boolean).join(' - ')
  }

  private databaseName(database?: {name: string}): string {
    return color.datastore(database?.name ?? color.gray('unknown'))
  }

  // A canceling migration keeps its databases until the cancellation finishes cleaning up
  private isActiveMigration(migration: ConfiguredMigration): boolean {
    return migration.status === 'cancelling'
      || migration.status === 'creating_target'
      || migration.status === 'preparing'
      || migration.status === 'migrating'
      || migration.status === 'promoting'
      || migration.status === 'ready'
  }

  // The source database version and status are only informational, so failures fetching them are ignored.
  // If this lookup fails we don't know whether the database is a follower, so it stays selectable as a
  // source and the API rejects it when it is one.
  private async loadSourceDetails(data: Data, sources: Source[]): Promise<void> {
    await Promise.allSettled(sources.map(async db => {
      const info = await (data.database.info(db.id) as Promise<DatabaseDescribeResult>)
      db.version = info.postgres_version || undefined
      db.following = info.following || undefined
      const status = info.info?.find(item => item.name === 'Status')?.values[0]
      db.status = status === undefined ? undefined : String(status)
    }))
  }

  private async loopMainMenu(data: Data, app: string): Promise<string> {
    // Update our database lists
    await this.refreshDatabasesAndMigrations(data)

    const pendingMigrations = this.migratableDatabases().filter(db => !this.migrationTargets.some(migration => migration.source_id === db.id && this.isActiveMigration(migration)))

    this.log(hux.styledHeader('Configured Migrations'))

    if (this.migrationTargets.length > 0) {
      /* eslint-disable perfectionist/sort-objects */
      this.log(hux.table(this.migrationTargets as MigrationRow[], {
        source: {
          get: (migration: MigrationRow) => this.databaseName(this.classicDatabases.find(db => db.id === migration.source_id)),
          header: 'Source Database',
        },
        destination: {
          get: (migration: MigrationRow) => this.databaseName(this.advancedDatabases.find(db => db.id === migration.target_id)),
          header: 'Destination Database',
        },
        method: {
          get: (migration: MigrationRow) => this.methodLabel(migration) ?? '',
          header: 'Method',
        },
        status: {
          get: (migration: MigrationRow) => migration.status_description ?? '',
          header: 'Status',
        },
      }, huxTableNoWrapOptions(this.noWrap)))
      /* eslint-enable perfectionist/sort-objects */
    } else {
      ux.stdout(`You haven't configured any migrations for ${color.app(app)} yet.\n`)
    }

    const choices: Array<DistinctChoice<{action: string}, ListChoiceMap<{action: string}>>> = this.migrationTargets.map(migration => ({
      name: `Manage migration from ${this.databaseName(this.classicDatabases.find(db => db.id === migration.source_id))} `
        + `to ${this.databaseName(this.advancedDatabases.find(db => db.id === migration.target_id))}`,
      value: migration.id,
    }))

    if (pendingMigrations.length > 0) {
      choices.push({
        name: 'Configure a new database migration',
        value: '__configure_migration',
      })
    } else {
      choices.push({
        disabled: this.configureDisabledReason(app),
        name: color.gray('Configure a new database migration'),
        value: '__configure_migration',
      })
    }

    choices.push(new Separator(), {name: 'Refresh', value: '__refresh'}, {name: 'Exit', value: '__exit'})

    const {action} = await this.prompt<{action: string}>({
      choices,
      message: 'What do you want to do?',
      name: 'action',
      type: 'list',
    })
    return action
  }

  // Versions can include the minor version (e.g. '16.4'), but we only compare and provision by major version
  private majorVersion(version?: string): string | undefined {
    return version?.split('.')[0]
  }

  private async manageMigration(data: Data, migrationId: string): Promise<void> {
    let action: string | undefined
    do {
      const migration = this.migrationTargets.find(migration => migration.id === migrationId)
      if (!migration) {
        ux.stdout(color.warning('\nThe migration is no longer available. Either a newer migration replaced it or its destination database no longer exists.\n'))
        return
      }

      this.printMigrationDetails(migration)

      // Disabled choices without a reason show the default "(Disabled)"
      const actionChoice = (name: string, value: string, enabled: boolean, disabledReason: null | string) => (
        enabled ? {name, value} : {disabled: disabledReason || true, name: color.gray(name), value}
      )
      action = (await this.prompt<{action: string}>({
        choices: [
          {name: 'Refresh', value: '__refresh'},
          // The API decides whether a migration can be started or canceled, and why not
          actionChoice('Start', '__start_migration', migration.can_start, migration.start_disabled_reason),
          actionChoice('Cancel', '__cancel_migration', migration.can_cancel, migration.cancel_disabled_reason),
          new Separator(),
          {name: 'Go back', value: '__go_back'},
        ],
        message: 'What do you want to do?',
        name: 'action',
        type: 'list',
      })).action

      // Going back from the confirmation changes nothing, so there's nothing to refresh
      let refresh = action === '__refresh'
      if (action === '__start_migration' || action === '__cancel_migration') {
        refresh = await this.confirmMigrationAction(data, migration, action === '__start_migration' ? 'start' : 'cancel')
      }

      if (refresh) {
        await this.refreshMigration(data, migration)
      }
    } while (action !== '__go_back')
  }

  private methodLabel(migration: ConfiguredMigration): string | undefined {
    return migration.migration_strategy ? migrationMethodLabels[migration.migration_strategy] : undefined
  }

  // Followers can't be a migration source, the API rejects them. Their leader must be migrated instead.
  private migratableDatabases(): Source[] {
    return this.classicDatabases.filter(db => !db.following)
  }

  // Guard the resolved source/target ids before issuing the prepare request: the
  // ids arrive as `string | undefined` (they're `let`s mutated inside the
  // selectSource/selectTarget closures, which TS can't narrow across the closure
  // boundary). Guarding here lets the call sites drop their non-null assertions
  // and keeps a leaked menu sentinel (a `__`-prefixed value) from ever being sent
  // to the API as a database id. Returns the ID of the configured migration.
  private async prepareMigration(
    data: Data,
    sourceId: string | undefined,
    targetId: string | undefined,
    method: 'full-load' | undefined,
  ): Promise<string> {
    if (!sourceId || sourceId.startsWith('__') || !targetId || targetId.startsWith('__') || !method) {
      throw new Error('Migration configuration is incomplete. Reconfigure the migration and try again.')
    }

    ux.action.start('Configuring migration')
    try {
      const migration = await data.postgresMigration.prepare(targetId, {
        method,
        source_id: sourceId,
      })
      ux.action.stop()
      return migration.id
    } catch (error) {
      ux.action.stop(color.red('!'))
      throw error
    }
  }

  private printMigrationDetails(migration: ConfiguredMigration): void {
    const sourceDatabase = this.classicDatabases.find(db => db.id === migration.source_id)
    const targetDatabase = this.advancedDatabases.find(db => db.id === migration.target_id)

    // Details without a value are omitted
    /* eslint-disable perfectionist/sort-objects */
    const details: Record<string, string | undefined> = {
      Source: this.databaseDetails(sourceDatabase, sourceDatabase?.version, sourceDatabase?.status),
      Destination: this.databaseDetails(targetDatabase, targetDatabase?.info?.version, hux.toTitleCase(targetDatabase?.info?.status)),
      Method: this.methodLabel(migration),
      'Configured at': migration.created_at ? renderTimestamp(migration.created_at) : undefined,
      Status: migration.status_description ?? undefined,
    }
    /* eslint-enable perfectionist/sort-objects */

    ux.stdout()
    this.log(hux.styledHeader('Migration Details'))
    this.log(hux.styledObject(details))
    ux.stdout()
  }

  private printVersionChangeWarning(sourceVersion?: string, targetVersion?: string): void {
    const sourceMajorVersion = Number(this.majorVersion(sourceVersion))
    const targetMajorVersion = Number(this.majorVersion(targetVersion))
    // Only upgrades: the API rejects migrations to an older major version
    if (!sourceMajorVersion || !targetMajorVersion || targetMajorVersion <= sourceMajorVersion) {
      return
    }

    ux.stdout(color.warning(heredoc`
      Warning: The destination database runs Postgres ${targetVersion}, but the source database runs Postgres ${sourceVersion}. Migrating the database also upgrades the Postgres version.

    `))
  }

  private async refreshDatabasesAndMigrations(data: Data): Promise<void> {
    // Fetch the app's classic migration sources, Advanced targets (each with its
    // `info` and any migration targeting it), and all configured migrations in a
    // single pass. Migrations of databases no longer on the app are dropped.
    const {migrations, sources, targets} = await data.postgresMigration.listMigrationContext(this.appName!)
    this.classicDatabases = sources
    this.advancedDatabases = targets
    this.migrationTargets = migrations as ConfiguredMigration[]
    await this.loadSourceDetails(data, this.classicDatabases)
  }

  // The details view only shows the migration and its two databases, so only those are reloaded
  private async refreshMigration(data: Data, migration: ConfiguredMigration): Promise<void> {
    const targetId = migration.target_id
    const [migrationResult, infoResult] = await Promise.allSettled([
      data.postgresMigration.find(targetId),
      data.postgres.info(targetId),
      this.loadSourceDetails(data, this.classicDatabases.filter(db => db.id === migration.source_id)),
    ])

    // A 404 means the destination database is gone, or no longer has a migration.
    const unexpectedError = [migrationResult, infoResult]
      .find(result => result.status === 'rejected' && !(result.reason instanceof NotFoundError))
    if (unexpectedError) {
      throw (unexpectedError as PromiseRejectedResult).reason
    }

    const target = this.advancedDatabases.find(db => db.id === targetId)
    if (target && infoResult.status === 'fulfilled') {
      target.info = infoResult.value
    }

    const refreshed = migrationResult.status === 'fulfilled' ? migrationResult.value as ConfiguredMigration | undefined : undefined
    this.migrationTargets = [
      ...this.migrationTargets.filter(m => m.target_id !== targetId),
      ...(refreshed ? [refreshed] : []),
    ]
  }

  private versionLabel(version?: string): string {
    return version ? ` ${color.gray(`v${version}`)}` : ''
  }
}
