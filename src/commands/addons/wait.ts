import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import * as color from '@heroku/heroku-cli-util/color'
import {addOnExtensions} from '@heroku/sdk/extensions/platform'
import {Args} from '@oclif/core'

import {pollAddonUntilDeprovisioned, waitForAddonProvisioning} from '../../lib/addons/addons-wait.js'
import notify from '../../lib/notify.js'
import {ExtendedAddon} from '../../lib/pg/types.js'
import {createSDK} from '../../lib/sdk.js'

// TODO: remove this type once the schema is fixed
type AddonWithDeprovisioningState = Omit<ExtendedAddon, 'state'> & {state?: 'deprovisioning' | ExtendedAddon['state']}

export default class Wait extends Command {
  static args = {
    addon: Args.string({description: 'unique identifier or globally unique name of the add-on'}),
  }
  static description = 'show provisioning status of the add-ons on the app'
  static enableJsonFlag = true
  static flags = {
    app: flags.app(),
    remote: flags.remote(),
    'wait-interval': flags.string({description: 'how frequently to poll in seconds'}),
  }
  public static notifier: (subtitle: string, message: string, success?: boolean) => void = notify
  static topic = 'addons'

  public async run(): Promise<AddonWithDeprovisioningState[]> {
    const {args, flags} = await this.parse(Wait)
    const {platform} = createSDK(this.heroku, {extensions: [addOnExtensions]})
    let addonsToWaitFor: AddonWithDeprovisioningState[]
    if (args.addon) {
      addonsToWaitFor = [await platform.addOn.resolve(args.addon, {appIdentity: flags.app}) as unknown as AddonWithDeprovisioningState]
    } else if (flags.app) {
      const addons = await platform.addOn.listByApp(flags.app) as unknown as AddonWithDeprovisioningState[]
      addonsToWaitFor = addons
    } else {
      const addons = await platform.addOn.list() as unknown as AddonWithDeprovisioningState[]
      addonsToWaitFor = addons
    }

    addonsToWaitFor = addonsToWaitFor.filter((addon: AddonWithDeprovisioningState) => addon.state === 'provisioning' || addon.state === 'deprovisioning')
    let interval = Number.parseInt(flags['wait-interval'] || '', 10)
    if (!interval || interval < 0) {
      interval = 5
    }

    // The add-ons as they ended up, not as they were before waiting.
    const finished: AddonWithDeprovisioningState[] = []
    for (const addon of addonsToWaitFor) {
      const startTime = new Date()
      const addonName: string = addon.name || ''
      if (addon.state === 'provisioning') {
        let addonResponse
        try {
          addonResponse = await waitForAddonProvisioning(platform, addon as Heroku.AddOn, interval)
        } catch (error) {
          Wait.notifier(`heroku addons:wait ${addonName}`, 'Add-on failed to provision', false)
          throw error
        }

        const configVars = (addonResponse.config_vars || [])
        if (configVars.length > 0) {
          const decoratedConfigVars = configVars.map(c => color.name(c))
            .join(', ')
          this.log(`Created ${color.addon(addonName)} as ${decoratedConfigVars}`)
        }

        if (Date.now() - startTime.valueOf() >= 1000 * 5) {
          Wait.notifier(`heroku addons:wait ${addonName}`, 'Add-on successfully provisioned')
        }

        finished.push(addonResponse as AddonWithDeprovisioningState)
      } else if (addon.state === 'deprovisioning') {
        const addonResponse = await pollAddonUntilDeprovisioned(platform, addon as Heroku.AddOn, interval)
        if (Date.now() - startTime.valueOf() >= 1000 * 5) {
          Wait.notifier(`heroku addons:wait ${addonName}`, 'Add-on successfully deprovisioned')
        }

        finished.push(addonResponse as AddonWithDeprovisioningState)
      }
    }

    return finished
  }
}
