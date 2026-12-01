import type {AddOn} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {
  color, hux, pg, utils,
} from '@heroku/heroku-cli-util'
import {addOnExtensions} from '@heroku/sdk/extensions/platform'
import {AddonProvisioningFailedError, type DeprovisioningAddOn} from '@heroku/sdk/resources/platform/add-on'
import {Args} from '@oclif/core'
import {ux} from '@oclif/core/ux'
import _ from 'lodash'

import notify from '../../lib/notify.js'
import {createSDK} from '../../lib/sdk.js'

export default class Destroy extends Command {
  static args = {
    addonName: Args.string({description: 'unique identifier or globally unique name of the add-on', required: true}),
  }
  static description = 'permanently destroy an add-on resource'
  static enableJsonFlag = true
  static examples = [`${color.command('addons:destroy [ADDON]... [flags]')}`]
  static flags = {
    app: flags.app(),
    confirm: flags.string({char: 'c'}),
    force: flags.boolean({char: 'f', description: 'allow destruction even if connected to other apps'}),
    remote: flags.remote(),
    wait: flags.boolean({description: 'watch add-on destruction status and exit when complete'}),
  }
  static hiddenAliases = ['addons:remove']
  public static notifier: (subtitle: string, message: string, success?: boolean) => void = notify
  static strict = false
  static topic = 'addons'

  public async run(): Promise<DeprovisioningAddOn[]> {
    const {argv, flags} = await this.parse(Destroy)
    const {app, confirm, wait} = flags
    const force = flags.force || process.env.HEROKU_FORCE === '1'
    const addonResolver = new utils.AddonResolver(this.heroku)
    const {platform} = createSDK(this.heroku, {extensions: [addOnExtensions]})

    const addons = await Promise.all(argv.map(name => addonResolver.resolve(name as string, app)))
    for (const addon of addons) {
      // prevent deletion of add-on when context.app is set but the addon is attached to a different app
      const addonApp = addon.app?.name
      if (app && addonApp !== app) {
        throw new Error(`${color.addon(addon.name ?? '')} is on ${color.app(addonApp ?? '')} not ${color.app(app)}`)
      }
    }

    const addonsByApp = Object.entries(_.groupBy(addons, 'app.name'))
    // Confirm every app before destroying anything, so a mismatch for a later app
    // can't leave the earlier apps' add-ons already destroyed.
    for (const [appName] of addonsByApp) {
      // eslint-disable-next-line no-await-in-loop
      await hux.confirmCommand({comparison: appName, confirmation: confirm, json: this.jsonEnabled()})
    }

    const destroyed: DeprovisioningAddOn[] = []
    for (const [, currentAddons] of addonsByApp) {
      for (const addon of currentAddons) {
        const addonName = addon.name ?? ''
        const appIdentity = addon.app?.name ?? ''
        try {
          ux.action.start(`Destroying ${color.addon(addonName)} on ${color.app(appIdentity)}`)
          const result = await platform.addOn.destroyAndWait(appIdentity, addonName, {
            force,
            onDeprovisioning: () => {
              // Two-phase UX: stop the "Destroying … on <app>" spinner as pending,
              // then surface a dedicated wait spinner while the SDK polls.
              ux.action.stop(color.info('pending'))
              this.log(`Waiting for ${color.addon(addonName)}...`)
              ux.action.start(`Destroying ${color.addon(addonName)}`)
            },
            wait,
          })

          const resultState = result.state
          if (resultState === 'deprovisioning') {
            // Async deprovisioning without --wait: leave the destruction running in the background.
            ux.action.stop(color.info('pending'))
            this.log(`${color.addon(addonName)} is being destroyed in the background. The app will restart when complete...`)
            this.log(`Run ${color.code('heroku addons:info ' + addonName)} to check destruction progress`)
          } else if (resultState === 'deprovisioned') {
            ux.action.stop()
          } else {
            // A synchronous delete that settled into an unexpected terminal state.
            ux.action.stop()
            throw new AddonProvisioningFailedError(result as AddOn)
          }

          if (wait) {
            Destroy.notifier(`heroku addons:destroy ${addonName}`, 'Add-on successfully deprovisioned')
          }

          destroyed.push(result)
        } catch (error) {
          if (wait) {
            Destroy.notifier(`heroku addons:destroy ${addonName}`, 'Add-on failed to deprovision', false)
          }

          throw this.toDestroyError(addon, error)
        }
      }
    }

    return destroyed
  }

  // The SDK's destroyAndWait surfaces platform/HTTP errors verbatim; the CLI owns the
  // friendly "can't destroy your database" / "add-on was unable to be destroyed" copy.
  private toDestroyError(addon: pg.ExtendedAddon, error: unknown): Error {
    const isAdvancedDatabase = utils.pg.isAdvancedDatabase(addon)

    if (error instanceof AddonProvisioningFailedError) {
      const {state} = error.addon
      return isAdvancedDatabase
        ? new Error(`You can't destroy a database with a ${state} status.`, {cause: error})
        : new Error(`The add-on was unable to be destroyed, with status ${state}.`, {cause: error})
    }

    const errorMessage = (error instanceof Error ? error.message : undefined) ?? error
    return isAdvancedDatabase
      ? new Error(`We can't destroy your database due to an error: ${errorMessage}. Try again or open a ticket with Heroku Support: https://help.heroku.com/`, {cause: error})
      : new Error(`The add-on was unable to be destroyed: ${errorMessage}.`, {cause: error})
  }
}
