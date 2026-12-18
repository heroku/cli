/* eslint-disable import/no-named-as-default-member */
import type {Migration, MigrationSource, MigrationTarget} from '@heroku/sdk/extensions/data'

import * as Heroku from '@heroku-cli/schema'
import {runCommand} from '@heroku-cli/test-utils'
import {NotFoundError} from '@heroku/heroku-fetch'
import {HerokuSDK} from '@heroku/sdk'
import ansis from 'ansis'
import {expect} from 'chai'
import inquirer from 'inquirer'
import mockStdin from 'mock-stdin'
import nock from 'nock'
import sinon from 'sinon'

import DataPgMigrate from '../../../../../src/commands/data/pg/migrate.js'
import PoolConfig from '../../../../../src/lib/data/pool-config.js'
import {DatabaseStatus, MigrationResponse, MigrationStatus} from '../../../../../src/lib/data/types.js'
import {clearLevelsAndPricingCache} from '../../../../../src/lib/data/utils.js'
import {
  createdMigrationResponse,
  existentMigrationResponse,
  levelsResponse,
  nonTargetAdvancedDbAttachment,
  nonTargetAdvancedDbInfo,
  premiumDbAttachment,
  pricingResponse,
  privateDbAttachment,
  shieldDbAttachment,
  standardDbAttachment,
  targetAdvancedDbAttachment,
  targetAdvancedDbInfo,
  unavailableAdvancedDbAttachment,
  unavailableAdvancedDbInfo,
} from '../../../../fixtures/data/pg/fixtures.js'

const {prompt} = inquirer

// Keystroke that selects the last enabled option of a list prompt: "Exit" on the
// main menu and "Go back" on the migration details menu. inquirer's list prompt
// re-indexes only the *enabled, non-separator* choices starting at 0, and arrow
// keys wrap around that list, so a single Up press from the initial cursor lands
// on the last option no matter how many options are enabled. A bare Enter would
// select whatever option is first, re-entering the menu and hanging on empty
// stdin — so every test's final keystroke uses EXIT, not '\n'.
const EXIT = '\u001B[A\n'
const GO_BACK = EXIT

type MigrationContext = {
  migrations: Migration[]
  sources: MigrationSource[]
  targets: MigrationTarget[]
}

// The command doesn't fetch addon-attachments or per-database migration/info
// itself — data.postgresMigration.listMigrationContext resolves the already
// classified sources (classic, owned, non-Essential), targets (Advanced, each
// with its availability `info` and any migration targeting it), and the flat
// migration list in one pass. These helpers build that pre-derived shape from
// the attachment fixtures so each test stubs the SDK's output directly.
type Attachment = {addon: {id: string; name: string}; name: string}

const toSource = (attachment: Attachment): MigrationSource =>
  ({...(attachment.addon as object), attachmentNames: [attachment.name]}) as unknown as MigrationSource

const toTarget = (attachment: Attachment, info?: unknown, migration?: Migration): MigrationTarget =>
  ({
    ...(attachment.addon as object), attachmentNames: [attachment.name], info, migration,
  }) as unknown as MigrationTarget

const asMigration = (migration: Partial<MigrationResponse>): Migration => migration as unknown as Migration

const migrationContext = (overrides: Partial<MigrationContext> = {}): MigrationContext => ({
  migrations: [],
  sources: [],
  targets: [],
  ...overrides,
})

const readyMigration: Partial<MigrationResponse> = {
  can_start: true,
  start_disabled_reason: null,
  status: MigrationStatus.READY,
  status_description: 'Ready to promote',
}

const cancellingMigration: Partial<MigrationResponse> = {
  can_cancel: false,
  can_start: false,
  cancel_disabled_reason: 'migration is canceling',
  start_disabled_reason: 'migration is canceling',
  status: MigrationStatus.CANCELLING,
  status_description: 'Canceling migration. Wait for the cancellation to finish before starting a new migration.',
}

// The standard database migrating to the target Advanced database
const targetMigration = (migration: Partial<MigrationResponse> = {}): Migration => asMigration({...existentMigrationResponse, ...migration})

const targetMigrationContext = (migration: Partial<MigrationResponse> = {}): MigrationContext => migrationContext({
  migrations: [targetMigration(migration)],
  sources: [toSource(standardDbAttachment)],
  targets: [toTarget(targetAdvancedDbAttachment, targetAdvancedDbInfo)],
})

// Classic sources (premium enabled, standard already a source via the existing
// migration), Advanced targets (nonTarget available, targetAdvanced already a
// destination, unavailable not available), and the one existing migration
// (source standard, target targetAdvanced).
const existingCandidateContext = (): MigrationContext => migrationContext({
  migrations: [targetMigration()],
  sources: [toSource(premiumDbAttachment), toSource(standardDbAttachment)],
  targets: [
    toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo),
    toTarget(targetAdvancedDbAttachment, targetAdvancedDbInfo),
    toTarget(unavailableAdvancedDbAttachment, unavailableAdvancedDbInfo),
  ],
})

const notFoundError = () => new NotFoundError(new Response(null, {status: 404}), {id: 'not_found', message: 'Add-on not found'})

interface FakeData {
  database: {
    info: sinon.SinonStub
  }
  postgres: {
    info: sinon.SinonStub
  }
  postgresMigration: {
    cancel: sinon.SinonStub
    find: sinon.SinonStub
    listMigrationContext: sinon.SinonStub
    prepare: sinon.SinonStub
    startWhenReady: sinon.SinonStub
  }
}

describe('data:pg:migrate', function () {
  // What the API currently returns. The SDK stubs read from it, and the stubs of
  // the actions that change it (configuring, starting, and canceling migrations,
  // and creating databases) update it.
  let context: MigrationContext
  let createAddonStub: sinon.SinonStub
  let fakeData: FakeData
  let mockedStdinInput: string[] = []
  let poolConfigLeaderInteractiveConfigStub: sinon.SinonStub
  let stdin: mockStdin.MockSTDIN

  // Replaces the migration of the target Advanced database
  const updateTargetMigration = (migration: Partial<MigrationResponse>) => {
    context.migrations = context.migrations.map(m => (m.target_id === targetAdvancedDbAttachment.addon.id ? ({...m, ...migration} as unknown as Migration) : m))
  }

  beforeEach(function () {
    context = migrationContext()
    createAddonStub = sinon.stub(DataPgMigrate.prototype, 'createAddon')
    poolConfigLeaderInteractiveConfigStub = sinon.stub(PoolConfig.prototype, 'leaderInteractiveConfig')
    fakeData = {
      database: {
        // The source database version and status are optional
        info: sinon.stub().resolves({}),
      },
      postgres: {
        info: sinon.stub().callsFake(async (id: string) => {
          const info = context.targets.find(target => target.id === id)?.info
          if (!info) throw notFoundError()
          return structuredClone(info)
        }),
      },
      postgresMigration: {
        cancel: sinon.stub().callsFake(async (targetId: string) => {
          updateTargetMigration(cancellingMigration)
          return context.migrations.find(m => m.target_id === targetId)
        }),
        find: sinon.stub().callsFake(async (targetId: string) => structuredClone(context.migrations.find(m => m.target_id === targetId))),
        listMigrationContext: sinon.stub().callsFake(async () => structuredClone(context)),
        prepare: sinon.stub().callsFake(async (targetId: string, {source_id: sourceId}: {source_id: string}) => {
          const migration = asMigration({...createdMigrationResponse, source_id: sourceId, target_id: targetId})
          context.migrations = [...context.migrations.filter(m => m.target_id !== targetId), migration]
          return migration
        }),
        startWhenReady: sinon.stub().callsFake(async (targetId: string) => {
          updateTargetMigration({
            can_start: false,
            start_disabled_reason: 'migration is running',
            status: MigrationStatus.MIGRATING,
            status_description: 'Migrating data',
          })
          return context.migrations.find(m => m.target_id === targetId)
        }),
      },
    }
    sinon.stub(HerokuSDK.prototype, 'data').get(() => fakeData)
    stdin = mockStdin.stdin()
    sinon.stub(DataPgMigrate.prototype, 'prompt').callsFake(async (...args: Parameters<typeof prompt>) => {
      process.nextTick(() => {
        const input = mockedStdinInput.shift()
        if (input) {
          stdin.send(input)
        } else {
          stdin.end()
        }
      })
      return prompt(...args)
    })
  })

  afterEach(function () {
    clearLevelsAndPricingCache()
    sinon.restore()
    stdin.restore()
    nock.cleanAll()
  })

  describe('main menu loop, without configured migrations', function () {
    it('hides the table output and shows the no migrations message', async function () {
      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).not.to.match(/Source Database\s+Destination Database\s+Method\s+Status/)
      expect(stdout).to.contain('You haven\'t configured any migrations for ⬢ myapp yet.')
    })

    it('enables configuring a new migration option when there are classic databases owned by the app', async function () {
      context = migrationContext({sources: [toSource(standardDbAttachment)]})

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('Configure a new database migration')
      expect(stdout).not.to.contain('- Configure a new database migration (')
    })

    it('disables configuring a new migration option when there are no classic databases owned by the app', async function () {
      // The SDK filters out foreign classic databases, so none reach the command.
      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('- Configure a new database migration (no classic Postgres databases on ⬢ myapp)')
    })

    it('doesn\'t show any migrations to manage', async function () {
      context = migrationContext({
        sources: [toSource(standardDbAttachment)],
        targets: [toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo)],
      })

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).not.to.contain('Manage migration')
    })
  })

  describe('main menu loop, with configured migrations', function () {
    it('shows the configured migrations table', async function () {
      context = targetMigrationContext()

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).not.to.contain('You haven\'t configured any migrations for ⬢ myapp yet.')
      expect(stdout).to.match(/Source Database\s+Destination Database\s+Method\s+Status/)
      expect(stdout).to.match(/⛁ postgresql-cubic-12345\s+⛁ postgresql-lively-12345\s+Streaming\s+Preparing databases/)
    })

    it('shows an option to manage each configured migration', async function () {
      context = migrationContext({
        migrations: [targetMigration(), asMigration(createdMigrationResponse)],
        sources: [toSource(premiumDbAttachment), toSource(standardDbAttachment)],
        targets: [
          toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo),
          toTarget(targetAdvancedDbAttachment, targetAdvancedDbInfo),
        ],
      })

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.match(/⛁ postgresql-convex-12345\s+⛁ postgresql-obscured-12345\s+Snapshot\s+Preparing databases/)
      expect(stdout).to.contain('Manage migration from ⛁ postgresql-convex-12345 to ⛁ postgresql-obscured-12345')
      expect(stdout).to.contain('Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345')
    })

    it('shows a migration whose source database is no longer on the app', async function () {
      context = migrationContext({
        migrations: [targetMigration(readyMigration)],
        targets: [toTarget(targetAdvancedDbAttachment, targetAdvancedDbInfo)],
      })

      mockedStdinInput = [
        '\n',    // Main menu: > Manage migration from ⛁ unknown to ⛁ postgresql-lively-12345
        GO_BACK, // Manage migration: > Go back
        EXIT,    // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.match(/⛁ unknown\s+⛁ postgresql-lively-12345\s+Streaming\s+Ready to promote/)
      expect(stdout).to.contain('Manage migration from ⛁ unknown to ⛁ postgresql-lively-12345')
      expect(stdout).to.match(/^Source:\s+⛁ unknown$/m)
      expect(stdout).to.match(/^ {2}Start *$/m)
      expect(stdout).to.match(/^ {2}Cancel *$/m)
    })

    it('accepts the --no-wrap flag and renders the migrations table', async function () {
      context = targetMigrationContext()

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--no-wrap'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.match(/⛁ postgresql-cubic-12345\s+⛁ postgresql-lively-12345\s+Streaming\s+Preparing databases/)
    })

    it('shows the status description in place of the status when present', async function () {
      context = targetMigrationContext({status: MigrationStatus.MIGRATING, status_description: 'syncing'})

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.match(/⛁ postgresql-cubic-12345\s+⛁ postgresql-lively-12345\s+Streaming\s+syncing/)
      expect(stdout).not.to.contain('Migrating')
    })

    it('re-fetches and re-renders the view when Refresh is selected', async function () {
      context = targetMigrationContext({status: MigrationStatus.PREPARING})
      fakeData.postgresMigration.listMigrationContext
        .onSecondCall()
        .resolves(targetMigrationContext({status: MigrationStatus.MIGRATING, status_description: 'Migrating data'}))

      // First input selects Refresh (Up/Up/Enter wraps back onto Refresh), second exits.
      mockedStdinInput = ['\u001B[A\u001B[A\n', EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(fakeData.postgresMigration.listMigrationContext.calledTwice).to.be.true
      expect(stdout).to.match(/⛁ postgresql-cubic-12345\s+⛁ postgresql-lively-12345\s+Streaming\s+Preparing databases/)
      expect(stdout).to.match(/⛁ postgresql-cubic-12345\s+⛁ postgresql-lively-12345\s+Streaming\s+Migrating data/)
    })

    it('disables configuring a new migration option when there are no additional classic databases pending migration', async function () {
      context = targetMigrationContext()

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('- Configure a new database migration (all classic Postgres databases on ⬢ myapp have an active migration)')
    })

    it('keeps the databases of a migration that is being canceled from new migrations', async function () {
      context = targetMigrationContext({status: MigrationStatus.CANCELLING})

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('- Configure a new database migration (all classic Postgres databases on ⬢ myapp have an active migration)')
    })

    it('enables configuring a new migration option when there are additional classic databases pending migration', async function () {
      context = targetMigrationContext()
      context.sources.push(toSource(premiumDbAttachment))

      mockedStdinInput = [EXIT]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('Configure a new database migration')
      expect(stdout).not.to.contain('- Configure a new database migration (')
    })
  })

  describe('manage a migration', function () {
    // Each test opens the migration details, goes back, and exits, unless it says otherwise
    const openAndCloseDetails = [
      '\n',    // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
      GO_BACK, // Manage migration: > Go back
      EXIT,    // Main menu: > Exit
    ]

    it('shows the migration details', async function () {
      context = targetMigrationContext()
      fakeData.database.info
        .withArgs(standardDbAttachment.addon.id)
        .resolves({info: [{name: 'Status', values: ['Available']}], postgres_version: '16.4'})

      mockedStdinInput = [...openAndCloseDetails]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('=== Migration Details')
      expect(stdout).to.match(/Source:\s+⛁ postgresql-cubic-12345 \(STANDARD_DB\) - standard-0 - Postgres 16\.4 - Available/)
      expect(stdout).to.match(/Destination:\s+⛁ postgresql-lively-12345 \(ADVANCED_DB\) - advanced - Postgres 17\.5 - Migrating/)
      expect(stdout).to.match(/Method:\s+Streaming/)
      expect(stdout).to.match(/Configured at:\s+2026-10-21 16:00 UTC/)
      expect(stdout).to.match(/Status:\s+Preparing databases/)
    })

    it('enables starting and canceling a ready migration', async function () {
      context = targetMigrationContext(readyMigration)

      mockedStdinInput = [...openAndCloseDetails]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.match(/^ {2}Start *$/m)
      expect(stdout).to.match(/^ {2}Cancel *$/m)
      expect(stdout).not.to.contain('- Start (')
      expect(stdout).not.to.contain('- Cancel (')
    })

    it('shows why the API doesn\'t allow starting a migration', async function () {
      context = targetMigrationContext({
        can_start: false,
        start_disabled_reason: 'migration is running',
        status: MigrationStatus.MIGRATING,
      })

      mockedStdinInput = [...openAndCloseDetails]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('- Start (migration is running)')
    })

    it('disables starting a migration when the API doesn\'t allow it or explain why', async function () {
      context = targetMigrationContext({...readyMigration, can_start: false})

      mockedStdinInput = [...openAndCloseDetails]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('- Start (Disabled)')
    })

    it('shows why the API doesn\'t allow canceling a migration', async function () {
      context = targetMigrationContext({
        can_cancel: false,
        cancel_disabled_reason: 'migration is promoting',
        status: MigrationStatus.PROMOTING,
      })

      mockedStdinInput = [...openAndCloseDetails]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('- Cancel (migration is promoting)')
    })

    it('disables canceling a migration when the API doesn\'t allow it or explain why', async function () {
      context = targetMigrationContext({can_cancel: false, status: MigrationStatus.MIGRATING})

      mockedStdinInput = [...openAndCloseDetails]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.contain('- Cancel (Disabled)')
    })

    it('refreshes the migration details when Refresh is selected', async function () {
      context = targetMigrationContext()
      fakeData.postgresMigration.find.resolves(targetMigration(readyMigration))

      mockedStdinInput = [
        '\n',    // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\n',    // Manage migration: > Refresh
        GO_BACK, // Manage migration: > Go back
        EXIT,    // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout.match(/=== Migration Details/g)?.length).to.equal(2)
      expect(stdout).to.match(/Status:\s+Preparing databases/)
      expect(stdout).to.match(/Status:\s+Ready to promote/)
    })

    it('goes back to the main menu when a newer migration replaces the migration', async function () {
      context = targetMigrationContext()
      fakeData.postgresMigration.find.callsFake(async () => {
        context = targetMigrationContext({id: 'a6d41b1c-3d3e-4ad5-a7a1-ef2d0ad09d6f'})
        return targetMigration({id: 'a6d41b1c-3d3e-4ad5-a7a1-ef2d0ad09d6f'})
      })

      mockedStdinInput = [
        '\n', // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\n', // Manage migration: > Refresh
        EXIT, // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout.match(/=== Migration Details/g)?.length).to.equal(1)
      expect(stdout).to.contain('The migration is no longer available. Either a newer migration replaced it or its destination database no longer exists.')
    })

    it('goes back to the main menu when the destination database of the migration is removed', async function () {
      context = targetMigrationContext()
      // The SDK resolves `undefined` when the destination database is gone
      fakeData.postgresMigration.find.callsFake(async () => {
        context = migrationContext({sources: [toSource(standardDbAttachment)]})
      })

      mockedStdinInput = [
        '\n', // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\n', // Manage migration: > Refresh
        EXIT, // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(fakeData.postgres.info.calledOnce).to.be.true
      expect(stdout.match(/=== Migration Details/g)?.length).to.equal(1)
      expect(stdout).to.contain('The migration is no longer available. Either a newer migration replaced it or its destination database no longer exists.')
    })

    it('surfaces unexpected errors when refreshing the migration details', async function () {
      context = targetMigrationContext()
      fakeData.postgres.info.rejects(new Error('info boom'))

      mockedStdinInput = [
        '\n', // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\n', // Manage migration: > Refresh (postgres.info rejects, command throws)
      ]

      const {error} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect((error as Error)?.message).to.equal('info boom')
    })

    it('surfaces a 404 that isn\'t a NotFoundError when refreshing the migration details', async function () {
      context = targetMigrationContext()
      fakeData.postgres.info.rejects(Object.assign(new Error('gone'), {statusCode: 404}))

      mockedStdinInput = [
        '\n', // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\n', // Manage migration: > Refresh (postgres.info rejects, command throws)
      ]

      const {error} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect((error as Error)?.message).to.equal('gone')
    })

    it('omits the migration details that aren\'t available', async function () {
      context = migrationContext({
        migrations: [targetMigration({migration_strategy: null})],
        sources: [toSource(standardDbAttachment)],
        targets: [toTarget(targetAdvancedDbAttachment)],
      })

      mockedStdinInput = [...openAndCloseDetails]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout).to.match(/Destination:\s+⛁ postgresql-lively-12345 \(ADVANCED_DB\) - advanced$/m)
      expect(stdout).not.to.contain('Method:')
      expect(stdout).to.match(/Status:\s+Preparing databases/)
    })
  })

  describe('refresh the migration details on an app with other databases', function () {
    it('only reloads the migration and its databases', async function () {
      context = migrationContext({
        migrations: [targetMigration()],
        sources: [toSource(standardDbAttachment), toSource(premiumDbAttachment)],
        targets: [
          toTarget(targetAdvancedDbAttachment, targetAdvancedDbInfo),
          toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo),
        ],
      })

      mockedStdinInput = [
        '\n',    // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\n',    // Manage migration: > Refresh
        GO_BACK, // Manage migration: > Go back
        EXIT,    // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(stdout.match(/=== Migration Details/g)?.length).to.equal(2)
      // Only the main menu, which loads twice, reloads all the app's databases
      expect(fakeData.postgresMigration.listMigrationContext.calledTwice).to.be.true
      expect(fakeData.postgresMigration.find.calledOnceWithExactly(targetAdvancedDbAttachment.addon.id)).to.be.true
      expect(fakeData.postgres.info.calledOnceWithExactly(targetAdvancedDbAttachment.addon.id)).to.be.true
      expect(fakeData.database.info.withArgs(standardDbAttachment.addon.id).callCount).to.equal(3)
      expect(fakeData.database.info.withArgs(premiumDbAttachment.addon.id).callCount).to.equal(2)
    })
  })

  describe('configure a database migration with an existing candidate target database for the migration', function () {
    beforeEach(function () {
      context = existingCandidateContext()
    })

    it('creates a new migration configuration when confirmed', async function () {
      mockedStdinInput = [
        '\u001B[B\n', // Main menu: > Configure a new database migration
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\n',         // Confirm migration configuration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      expect(fakeData.postgresMigration.prepare.calledOnce).to.be.true
      expect(fakeData.postgresMigration.prepare.firstCall.args[0]).to.equal(nonTargetAdvancedDbAttachment.addon.id)
      expect(fakeData.postgresMigration.prepare.firstCall.args[1]).to.deep.equal({
        method: 'full-load',
        source_id: premiumDbAttachment.addon.id,
      })
      // The confirmation message is shown
      expect(stdout).to.contain('By continuing, we prepare the necessary steps for the migration.')
      expect(stdout).to.contain('Preparing the migration deletes all the data on the destination database ⛁ postgresql-obscured-12345.')
      expect(stderr).to.equal('Configuring migration... done\n')
      // The details of the new migration are shown
      expect(stdout).to.match(/Source:\s+⛁ postgresql-convex-12345 \(PREMIUM_DB\) - premium-0/)
      expect(stdout).to.match(/Destination:\s+⛁ postgresql-obscured-12345 \(OTHER_ADVANCED_DB\) - advanced - Postgres 17\.5 - Available/)
      expect(stdout).to.match(/Configured at:\s+2026-10-21 17:30 UTC/)
      // The new migration is shown on the configured migrations table
      expect(stdout).to.match(/⛁ postgresql-convex-12345\s+⛁ postgresql-obscured-12345\s+Snapshot\s+Preparing databases/)
    })

    it('surfaces the error and marks the spinner failed when preparing the migration fails', async function () {
      fakeData.postgresMigration.prepare.rejects(new Error('prepare boom'))

      mockedStdinInput = [
        '\u001B[B\n', // Main menu: > Configure a new database migration
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\n',         // Confirm migration configuration: > Confirm (prepare rejects, command throws)
      ]

      const {error, stderr} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      expect(fakeData.postgresMigration.prepare.calledOnce).to.be.true
      expect((error as Error)?.message).to.equal('prepare boom')
      // The spinner stops with the failure marker instead of "done".
      expect(ansis.strip(stderr)).to.contain('Configuring migration... !')
      expect(stderr).to.not.contain('done')
    })

    it('shows the expected list of source databases', async function () {
      mockedStdinInput = [
        '\u001B[B\n', // Main menu: > Configure a new database migration
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\n',         // Confirm migration configuration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      const sourceDatabaseList = stdout.match(/(?<=Select the source database: \(Use arrow keys\)\n)(.*?)(?=Go back)/s)?.[1]
      expect(stderr).to.equal('Configuring migration... done\n')
      // The database that is already a migration source should be disabled.
      expect(sourceDatabaseList).to.contain(`⛁ ${standardDbAttachment.addon.name} as STANDARD_DB (already a source database for an active migration)`)
      // The Premium database should be enabled.
      expect(sourceDatabaseList).to.contain(`⛁ ${premiumDbAttachment.addon.name} as PREMIUM_DB`)
      expect(sourceDatabaseList).not.to.contain(`⛁ ${premiumDbAttachment.addon.name} as PREMIUM_DB (already a source database for an active migration)`)
    })

    it('shows the expected list of target databases', async function () {
      mockedStdinInput = [
        '\u001B[B\n', // Main menu: > Configure a new database migration
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\n',         // Confirm migration configuration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      const targetDatabaseList = stdout.match(/(?<=Select the destination database: \(Use arrow keys\)\n)(.*?)(?=Go back)/s)?.[1]
      expect(stderr).to.equal('Configuring migration... done\n')
      // The database that is already a migration destination should be disabled.
      expect(targetDatabaseList).to.contain(`⛁ ${targetAdvancedDbAttachment.addon.name} v17.5 as ADVANCED_DB (already a destination database for an active migration)`)
      // The non-target Advanced database should be enabled.
      expect(targetDatabaseList).to.contain(`⛁ ${nonTargetAdvancedDbAttachment.addon.name} v17.5 as OTHER_ADVANCED_DB`)
      expect(targetDatabaseList).not.to.contain(`⛁ ${nonTargetAdvancedDbAttachment.addon.name} v17.5 as OTHER_ADVANCED_DB (already a destination database for an active migration)`)
      // The unavailable database should be disabled.
      expect(targetDatabaseList).to.contain(`⛁ ${unavailableAdvancedDbAttachment.addon.name} v17.5 as UNAVAILABLE_DB (database isn't available)`)
    })

    it('allows the user to navigate back on every step', async function () {
      mockedStdinInput = [
        '\u001B[B\n', // Main menu: > Configure a new database migration
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\u001B[A\n', // Confirm migration configuration: > Go back
        '\u001B[A\n', // Select target database: > Go back
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\n',         // Confirm migration configuration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      expect(stderr).to.equal('Configuring migration... done\n')
      expect(stdout.match(/Select the source database: \(Use arrow keys\)/g)?.length).to.equal(2)
      expect(stdout.match(/Select the destination database: \(Use arrow keys\)/g)?.length).to.equal(3)
      expect(stdout.match(/Confirm migration configuration: \(Use arrow keys\)/g)?.length).to.equal(2)
    })
  })

  describe('apps with follower databases', function () {
    const followerInfo = {following: 'postgres://leader.example.com/db', postgres_version: '16.4'}
    const leaderInfo = {postgres_version: '16.4'}

    // Sets up the app's classic sources and what data.database.info returns for each (an Error rejects).
    // The target Advanced database and its migration from the standard database only exist when
    // `withMigration` is set.
    function mockApp(sources: Array<[Attachment, Error | object]>, withMigration: boolean) {
      context = migrationContext({
        migrations: withMigration ? [targetMigration()] : [],
        sources: sources.map(([attachment]) => toSource(attachment)),
        targets: [
          ...(withMigration ? [toTarget(targetAdvancedDbAttachment, targetAdvancedDbInfo)] : []),
          toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo),
        ],
      })
      for (const [attachment, info] of sources) {
        const stub = fakeData.database.info.withArgs(attachment.addon.id)
        if (info instanceof Error) {
          stub.rejects(info)
        } else {
          stub.resolves(info)
        }
      }
    }

    function sourceList(stdout: string) {
      return stdout.match(/(?<=Select the source database: \(Use arrow keys\)\n)(.*?)(?=Go back)/s)?.[1]
    }

    it('shows followers as disabled source databases with the reason', async function () {
      mockApp([[standardDbAttachment, leaderInfo], [premiumDbAttachment, followerInfo], [privateDbAttachment, leaderInfo]], true)
      mockedStdinInput = [
        '\u001B[B\n', // Main menu: > Configure a new database migration
        GO_BACK, // Select source database: > Go back
        EXIT, // Main menu: > Exit
      ]

      const {error, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      const list = sourceList(stdout)
      expect(list).to.contain(`⛁ ${premiumDbAttachment.addon.name} v16.4 as PREMIUM_DB (follower database, migrate its leader instead)`)
      expect(list).to.contain(`⛁ ${privateDbAttachment.addon.name} v16.4 as PRIVATE_DB`)
      expect(list).not.to.contain('PRIVATE_DB (')
      expect(list).to.contain(`⛁ ${standardDbAttachment.addon.name} v16.4 as STANDARD_DB (already a source database for an active migration)`)
    })

    it('keeps a database selectable when the follower lookup fails', async function () {
      mockApp([[standardDbAttachment, leaderInfo], [premiumDbAttachment, new Error('Something went wrong')]], true)
      mockedStdinInput = [
        '\u001B[B\n', // Main menu: > Configure a new database migration
        GO_BACK, // Select source database: > Go back
        EXIT, // Main menu: > Exit
      ]

      const {error, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      const list = sourceList(stdout)
      expect(list).to.contain(`⛁ ${premiumDbAttachment.addon.name} as PREMIUM_DB`)
      expect(list).not.to.contain('follower database')
    })

    it('disables configuring a migration and says what to do when the only classic database is a follower', async function () {
      mockApp([[premiumDbAttachment, followerInfo]], false)
      mockedStdinInput = [EXIT]

      const {error, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stdout.replaceAll(/\s+/g, ' ')).to.contain('Configure a new database migration (the classic Postgres database on ⬢ myapp is a follower. Migrate its leader from the leader\'s app, or run heroku pg:unfollow <database> first)')
    })

    it('uses the plural message when all the classic databases are followers', async function () {
      mockApp([[premiumDbAttachment, followerInfo], [standardDbAttachment, followerInfo]], false)
      mockedStdinInput = [EXIT]

      const {error, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stdout.replaceAll(/\s+/g, ' ')).to.contain('the classic Postgres databases on ⬢ myapp are followers. Migrate their leaders from the leaders\' apps, or run heroku pg:unfollow <database> first)')
    })

    it('mentions both causes when followers and databases with an active migration are mixed', async function () {
      mockApp([[standardDbAttachment, leaderInfo], [premiumDbAttachment, followerInfo]], true)
      mockedStdinInput = [EXIT]

      const {error, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stdout.replaceAll(/\s+/g, ' ')).to.contain('Configure a new database migration (the classic Postgres databases on ⬢ myapp are followers or have an active migration)')
    })

    it('still shows the name of a follower that is the source of a migration', async function () {
      mockApp([[standardDbAttachment, followerInfo]], true)
      mockedStdinInput = [EXIT]

      const {error, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stdout).to.match(new RegExp(`⛁ ${standardDbAttachment.addon.name}\\s+⛁ ${targetAdvancedDbAttachment.addon.name}`))
      expect(stdout).to.contain(`Manage migration from ⛁ ${standardDbAttachment.addon.name} to ⛁ ${targetAdvancedDbAttachment.addon.name}`)
    })
  })

  describe('configure a database migration with a provisioning target database', function () {
    it('allows selecting a target database that is still provisioning', async function () {
      context = migrationContext({
        sources: [toSource(premiumDbAttachment)],
        targets: [toTarget(nonTargetAdvancedDbAttachment, {...nonTargetAdvancedDbInfo, status: DatabaseStatus.PROVISIONING})],
      })

      mockedStdinInput = [
        '\n',    // Main menu: > Configure a new database migration
        '\n',    // Select source database: > Premium database
        '\n',    // Select target database: > Provisioning Advanced database
        '\n',    // Confirm migration configuration: > Confirm
        GO_BACK, // Manage migration: > Go back
        EXIT,    // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      expect(fakeData.postgresMigration.prepare.firstCall.args[0]).to.equal(nonTargetAdvancedDbAttachment.addon.id)
      expect(stderr).to.equal('Configuring migration... done\n')
      expect(stdout).not.to.contain('database isn\'t available')
    })
  })

  describe('configure a database migration with the hidden --method flag', function () {
    it('rejects unsupported method values', async function () {
      const {error} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=streaming'])
      expect(error?.message).to.match(/Expected --method=streaming to be one of: snapshot/)
    })
  })

  describe('configure a database migration with a new target database created for the migration', function () {
    beforeEach(function () {
      poolConfigLeaderInteractiveConfigStub.resolves({
        action: '__confirm',
        highAvailability: true,
        level: '4G-Performance',
      })
      createAddonStub.callsFake(async () => {
        context.targets.push(toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo))
        return nonTargetAdvancedDbAttachment.addon as unknown as Heroku.AddOn
      })
      // Creating the new target database still fetches levels/pricing over the
      // data API (not migrated). These endpoints are fixed regardless of tier.
      nock('https://api.data.heroku.com')
        .persist()
        .get('/data/postgres/v1/levels/advanced')
        .reply(200, levelsResponse)
        .get('/data/postgres/v1/pricing')
        .reply(200, pricingResponse)
    })

    for (const {attachment, description, plan} of [
      {attachment: premiumDbAttachment, description: 'without private or shield networking for a non-Private/Shield', plan: 'heroku-postgresql:advanced'},
      {attachment: privateDbAttachment, description: 'with private networking for a Private', plan: 'heroku-postgresql:advanced-private'},
      {attachment: shieldDbAttachment, description: 'with shield networking for a Shield', plan: 'heroku-postgresql:advanced-shield'},
    ]) {
      it(`creates a database ${description} source database`, async function () {
        context = migrationContext({
          migrations: [targetMigration()],
          sources: [toSource(attachment), toSource(standardDbAttachment)],
          targets: [toTarget(targetAdvancedDbAttachment, targetAdvancedDbInfo)],
        })

        mockedStdinInput = [
          '\u001B[B\n', // Main menu: > Configure a new database migration
          '\n',         // Select source database: > Premium, Private, or Shield database
          '\n',         // Select target database: > Create a new Advanced database
          '\n',         // Confirm migration configuration: > Confirm
          GO_BACK,      // Manage migration: > Go back
          EXIT,         // Main menu: > Exit
        ]

        const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

        expect(stderr).to.equal('Configuring migration... done\n')
        expect(stdout).to.contain('→ Configure Leader Pool')
        expect(createAddonStub.calledOnce).to.be.true
        expect(createAddonStub.args[0][0]).to.equal(attachment.addon.app.name)
        expect(createAddonStub.args[0][1]).to.equal(plan)
        expect(createAddonStub.args[0][4]).to.deep.include({
          config: {
            'high-availability': true,
            level: '4G-Performance',
          },
        })
        // The migration is created against the newly provisioned target database.
        expect(fakeData.postgresMigration.prepare.firstCall.args[0]).to.equal(nonTargetAdvancedDbAttachment.addon.id)
        expect(fakeData.postgresMigration.prepare.firstCall.args[1]).to.deep.equal({
          method: 'full-load',
          source_id: attachment.addon.id,
        })
      })
    }
  })

  describe('start a migration', function () {
    it('starts the migration', async function () {
      context = targetMigrationContext(readyMigration)

      mockedStdinInput = [
        '\n',         // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\n', // Manage migration: > Start
        '\n',         // Confirm to start migration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(fakeData.postgresMigration.startWhenReady.calledOnceWithExactly(targetAdvancedDbAttachment.addon.id)).to.be.true
      // The confirmation message is displayed
      expect(stdout).to.contain('Your database ⛁ postgresql-cubic-12345 will be unavailable after starting the migration until the migration is complete.')
      expect(stderr).to.equal('Starting migration of ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345... done\n')
      // The migration details are refreshed after starting the migration
      expect(stdout).to.match(/Status:\s+Migrating data/)
      expect(stdout).to.contain('- Start (migration is running)')
    })

    it('surfaces the error and marks the spinner failed when starting the migration fails', async function () {
      context = targetMigrationContext(readyMigration)
      fakeData.postgresMigration.startWhenReady.rejects(new Error('start boom'))

      mockedStdinInput = [
        '\n',         // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\n', // Manage migration: > Start
        '\n',         // Confirm to start migration: > Confirm (startWhenReady rejects, command throws)
      ]

      const {error, stderr} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(fakeData.postgresMigration.startWhenReady.calledOnce).to.be.true
      expect((error as Error)?.message).to.equal('start boom')
      expect(ansis.strip(stderr)).to.contain('Starting migration of ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345... !')
      expect(stderr).to.not.contain('done')
    })

    it('goes back to the migration details without starting the migration', async function () {
      context = targetMigrationContext(readyMigration)

      mockedStdinInput = [
        '\n',         // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\n', // Manage migration: > Start
        '\u001B[A\n', // Confirm to start migration: > Go back
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(fakeData.postgresMigration.startWhenReady.called).to.be.false
      // Going back from the confirmation changes nothing, so the details aren't refreshed
      expect(fakeData.postgresMigration.find.called).to.be.false
      expect(stdout.match(/Confirm to start migration: \(Use arrow keys\)/g)?.length).to.equal(1)
      expect(stdout.match(/=== Migration Details/g)?.length).to.equal(2)
    })
  })

  describe('cancel a migration', function () {
    it('cancels a ready migration', async function () {
      context = targetMigrationContext(readyMigration)

      mockedStdinInput = [
        '\n',                 // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\u001B[B\n', // Manage migration: > Cancel
        '\n',                 // Confirm to cancel migration: > Confirm
        GO_BACK,              // Manage migration: > Go back
        EXIT,                 // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(fakeData.postgresMigration.cancel.calledOnceWithExactly(targetAdvancedDbAttachment.addon.id)).to.be.true
      // The confirmation message is displayed
      expect(stdout).to.contain('After canceling, you must create a new migration configuration')
      expect(stdout).not.to.contain('Canceling stops the running migration')
      expect(stderr).to.equal('Canceling migration of ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345... done\n')
      // The migration details are refreshed after canceling the migration
      expect(stdout).to.match(/Status:\s+Canceling migration\. Wait for the cancellation to finish before starting a new migration\./)
      expect(stdout).to.contain('- Start (migration is canceling)')
      expect(stdout).to.contain('- Cancel (migration is canceling)')
    })

    it('cancels a running migration', async function () {
      context = targetMigrationContext({status: MigrationStatus.MIGRATING, status_description: 'Migrating data'})

      mockedStdinInput = [
        '\n',         // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\n', // Manage migration: > Cancel
        '\n',         // Confirm to cancel migration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(fakeData.postgresMigration.cancel.calledOnceWithExactly(targetAdvancedDbAttachment.addon.id)).to.be.true
      // The running migration confirmation message is displayed
      expect(stdout).to.contain('Canceling stops the running migration and makes ⛁ postgresql-cubic-12345 available again.')
      expect(stdout).to.contain('You\'ll receive an email when ⛁ postgresql-cubic-12345 is available.')
      expect(stdout).to.contain('After canceling, you must create a new migration configuration')
      expect(stderr).to.equal('Canceling migration of ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345... done\n')
      expect(stdout).to.match(/Status:\s+Canceling migration\. Wait for the cancellation to finish before starting a new migration\./)
    })

    it('cancels a migration that is being prepared', async function () {
      context = targetMigrationContext({status: MigrationStatus.PREPARING})

      mockedStdinInput = [
        '\n',         // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\n', // Manage migration: > Cancel
        '\n',         // Confirm to cancel migration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(fakeData.postgresMigration.cancel.calledOnceWithExactly(targetAdvancedDbAttachment.addon.id)).to.be.true
      expect(stderr).to.equal('Canceling migration of ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345... done\n')
    })

    it('surfaces the error and marks the spinner failed when canceling the migration fails', async function () {
      context = targetMigrationContext(readyMigration)
      fakeData.postgresMigration.cancel.rejects(new Error('Cannot cancel migration in current state'))

      mockedStdinInput = [
        '\n',                 // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\u001B[B\n', // Manage migration: > Cancel
        '\n',                 // Confirm to cancel migration: > Confirm (cancel rejects, command throws)
      ]

      const {error, stderr} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(fakeData.postgresMigration.cancel.calledOnce).to.be.true
      expect((error as Error)?.message).to.contain('Cannot cancel migration in current state')
      expect(ansis.strip(stderr)).to.contain('Canceling migration of ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345... !')
      expect(stderr).to.not.contain('done')
    })

    it('goes back to the migration details without canceling the migration', async function () {
      context = targetMigrationContext(readyMigration)

      mockedStdinInput = [
        '\n',                 // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\u001B[B\n', // Manage migration: > Cancel
        '\u001B[A\n',         // Confirm to cancel migration: > Go back
        GO_BACK,              // Manage migration: > Go back
        EXIT,                 // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(stderr).to.equal('')
      expect(fakeData.postgresMigration.cancel.called).to.be.false
      expect(fakeData.postgresMigration.find.called).to.be.false
      expect(stdout.match(/Confirm to cancel migration: \(Use arrow keys\)/g)?.length).to.equal(1)
      expect(stdout.match(/=== Migration Details/g)?.length).to.equal(2)
    })
  })

  describe('interactive migration method selection', function () {
    beforeEach(function () {
      context = migrationContext({
        sources: [toSource(premiumDbAttachment)],
        targets: [toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo)],
      })
    })

    it('allows the user to select the snapshot migration method', async function () {
      mockedStdinInput = [
        '\n',    // Main menu: > Configure a new database migration
        '\n',    // Select source database: > Premium database
        '\n',    // Select target database: > Non-target Advanced database
        '\n',    // Select the migration method: > Snapshot (first option)
        '\n',    // Confirm migration configuration: > Confirm
        GO_BACK, // Manage migration: > Go back
        EXIT,    // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(fakeData.postgresMigration.prepare.firstCall.args[1]).to.deep.equal({
        method: 'full-load',
        source_id: premiumDbAttachment.addon.id,
      })
      expect(stderr).to.equal('Configuring migration... done\n')
      expect(stdout).to.match(/Select the migration method: Snapshot/)
    })

    it('allows the user to go back from method selection to target selection', async function () {
      mockedStdinInput = [
        '\n',         // Main menu: > Configure a new database migration
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\u001B[A\n', // Select the migration method: > Go back
        '\u001B[A\n', // Select target database: > Go back
        '\u001B[A\n', // Select source database: > Go back (exits configure)
        EXIT,         // Main menu: > Exit
      ]

      const {error, stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(error).to.be.undefined
      expect(fakeData.postgresMigration.prepare.called).to.be.false
      expect(stderr).to.equal('')
      expect(stdout).to.match(/Select the migration method: Go back/)
    })

    it('prompts for the migration method again after going back from confirmation', async function () {
      mockedStdinInput = [
        '\n',         // Main menu: > Configure a new database migration
        '\n',         // Select source database: > Premium database
        '\n',         // Select target database: > Non-target Advanced database
        '\n',         // Select the migration method: > Snapshot (first pass)
        '\u001B[A\n', // Confirm migration configuration: > Go back
        '\n',         // Select the migration method: > Snapshot (second pass)
        '\n',         // Confirm migration configuration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(stderr).to.equal('Configuring migration... done\n')
      // The method prompt is presented on both passes, not skipped the second
      // time. The "(Use arrow keys)" hint renders only on a prompt's first paint,
      // so counting it yields one match per distinct method prompt.
      expect(stdout.match(/Select the migration method: \(Use arrow keys\)/g)?.length).to.equal(2)
      expect(fakeData.postgresMigration.prepare.firstCall.args[1]).to.deep.equal({
        method: 'full-load',
        source_id: premiumDbAttachment.addon.id,
      })
    })

    it('skips the method selection prompt when --method=snapshot is provided', async function () {
      mockedStdinInput = [
        '\n',    // Main menu: > Configure a new database migration
        '\n',    // Select source database: > Premium database
        '\n',    // Select target database: > Non-target Advanced database
        '\n',    // Confirm migration configuration: > Confirm (no method prompt)
        GO_BACK, // Manage migration: > Go back
        EXIT,    // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      expect(fakeData.postgresMigration.prepare.firstCall.args[1]).to.deep.equal({
        method: 'full-load',
        source_id: premiumDbAttachment.addon.id,
      })
      expect(stderr).to.equal('Configuring migration... done\n')
      expect(stdout).not.to.contain('Select the migration method')
    })
  })

  describe('Postgres versions', function () {
    const configureMigration = [
      '\n',    // Main menu: > Configure a new database migration
      '\n',    // Select source database: > Premium database
      '\n',    // Select target database: > Non-target Advanced database, or Create a new Advanced database
      '\n',    // Confirm migration configuration: > Confirm
      GO_BACK, // Manage migration: > Go back
      EXIT,    // Main menu: > Exit
    ]

    it('shows the database versions and warns about a major version change when configuring a migration', async function () {
      context = migrationContext({
        sources: [toSource(premiumDbAttachment)],
        targets: [toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo)],
      })
      fakeData.database.info.withArgs(premiumDbAttachment.addon.id).resolves({postgres_version: '16.4'})

      mockedStdinInput = [...configureMigration]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      expect(stderr).to.equal('Configuring migration... done\n')
      expect(stdout).to.contain(`⛁ ${premiumDbAttachment.addon.name} v16.4 as PREMIUM_DB`)
      expect(stdout).to.contain(`⛁ ${nonTargetAdvancedDbAttachment.addon.name} v17.5 as OTHER_ADVANCED_DB`)
      expect(stdout).to.contain('Warning: The destination database runs Postgres 17.5, but the source database runs Postgres 16.4. Migrating the database also upgrades the Postgres version.')
      expect(stdout).to.match(/Source:\s+⛁ postgresql-convex-12345 \(PREMIUM_DB\) - premium-0 - Postgres 16\.4$/m)
      expect(stdout).to.match(/Destination:\s+⛁ postgresql-obscured-12345 \(OTHER_ADVANCED_DB\) - advanced - Postgres 17\.5 - Available/)
    })

    // The destination runs Postgres 17.5. The API rejects migrations to an older major version, so there's nothing to warn about.
    for (const {description, sourceVersion} of [
      {description: 'the major versions match', sourceVersion: '17.2'},
      {description: 'the destination runs an older major version', sourceVersion: '18.1'},
    ]) {
      it(`does not warn about a version change when ${description}`, async function () {
        context = migrationContext({
          sources: [toSource(premiumDbAttachment)],
          targets: [toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo)],
        })
        fakeData.database.info.withArgs(premiumDbAttachment.addon.id).resolves({postgres_version: sourceVersion})

        mockedStdinInput = [...configureMigration]

        const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

        expect(stderr).to.equal('Configuring migration... done\n')
        expect(stdout).to.contain(`⛁ ${premiumDbAttachment.addon.name} v${sourceVersion} as PREMIUM_DB`)
        expect(stdout).not.to.contain('The destination database runs Postgres')
      })
    }

    it('provisions a new destination database on the source database major version', async function () {
      poolConfigLeaderInteractiveConfigStub.resolves({
        action: '__confirm',
        highAvailability: true,
        level: '4G-Performance',
      })
      createAddonStub.callsFake(async () => {
        context.targets.push(toTarget(nonTargetAdvancedDbAttachment, nonTargetAdvancedDbInfo))
        return nonTargetAdvancedDbAttachment.addon as unknown as Heroku.AddOn
      })
      nock('https://api.data.heroku.com')
        .get('/data/postgres/v1/levels/advanced')
        .reply(200, levelsResponse)
        .get('/data/postgres/v1/pricing')
        .reply(200, pricingResponse)
      context = migrationContext({sources: [toSource(premiumDbAttachment)]})
      fakeData.database.info.withArgs(premiumDbAttachment.addon.id).resolves({postgres_version: '16.4'})

      mockedStdinInput = [...configureMigration]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp', '--method=snapshot'])

      expect(stderr).to.equal('Configuring migration... done\n')
      expect(createAddonStub.calledOnce).to.be.true
      expect(createAddonStub.args[0][4]).to.deep.include({
        config: {
          'high-availability': true,
          level: '4G-Performance',
          version: '16',
        },
      })
      expect(stdout).not.to.contain('The destination database runs Postgres')
    })

    it('warns about a major version change when starting a migration', async function () {
      context = targetMigrationContext(readyMigration)
      fakeData.database.info.withArgs(standardDbAttachment.addon.id).resolves({postgres_version: '16.4'})

      mockedStdinInput = [
        '\n',         // Main menu: > Manage migration from ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345
        '\u001B[B\n', // Manage migration: > Start
        '\n',         // Confirm to start migration: > Confirm
        GO_BACK,      // Manage migration: > Go back
        EXIT,         // Main menu: > Exit
      ]

      const {stderr, stdout} = await runCommand(DataPgMigrate, ['--app=myapp'])

      expect(stderr).to.equal('Starting migration of ⛁ postgresql-cubic-12345 to ⛁ postgresql-lively-12345... done\n')
      expect(stdout).to.match(/Source:\s+⛁ postgresql-cubic-12345 \(STANDARD_DB\) - standard-0 - Postgres 16\.4$/m)
      expect(stdout).to.contain('Warning: The destination database runs Postgres 17.5, but the source database runs Postgres 16.4. Migrating the database also upgrades the Postgres version.')
    })
  })
})
