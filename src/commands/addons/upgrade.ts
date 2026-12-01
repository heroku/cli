import type {AddOn, Plan} from '@heroku-cli/schema'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {HerokuSDK} from '@heroku/sdk'
import {addOnExtensions} from '@heroku/sdk/extensions/platform'
import {AddonAmbiguousError} from '@heroku/sdk/resources/platform/add-on'
import {Args, ux} from '@oclif/core'

import {formatPriceText} from '../../lib/addons/util.js'
import {createSDK} from '../../lib/sdk.js'

type Platform = HerokuSDK<readonly [typeof addOnExtensions]>['platform']

function isApiError(error: unknown): error is Error & {statusCode: number} {
  return error instanceof Error && 'statusCode' in error && typeof (error as {statusCode?: unknown}).statusCode === 'number'
}

export default class Upgrade extends Command {
  static aliases = ['addons:downgrade']
  static args = {
    addon: Args.string({description: 'unique identifier or globally unique name of the add-on', required: true}),
    plan: Args.string({description: 'unique identifier or name of the plan'}),
  }
  static description = `change add-on plan.
  See available plans with \`heroku addons:plans SERVICE\`.

  Note that \`heroku addons:upgrade\` and \`heroku addons:downgrade\` are the same.\
  Either one can be used to change an add-on plan up or down.

  https://devcenter.heroku.com/articles/managing-add-ons
  `
  static enableJsonFlag = true
  static examples = [
    `# Upgrade an add-on by service name:
    ${color.command('heroku addons:upgrade heroku-redis:premium-2')}`,
    `# Upgrade a specific add-on:
    ${color.command('heroku addons:upgrade swimming-briskly-123 heroku-redis:premium-2')}`,
  ]
  static flags = {
    app: flags.app(),
    remote: flags.remote(),
  }
  static topic = 'addons'

  protected buildApiErrorMessage(errorMessage: string, ctx: any) {
    const {args: {addon, plan}, flags: {app}} = ctx
    const example = errorMessage.split(', ')[2] || 'redis-triangular-1234'
    return `${errorMessage}

Multiple add-ons match ${color.addon(addon)}${app ? ' on ' + color.app(app) : ''}
It is not clear which add-on's plan you are trying to change.

Specify the add-on name instead of the name of the add-on service.
For example, instead of: ${color.blue('heroku addons:upgrade ' + addon + ' ' + (plan || ''))}
Run this: ${color.blue('heroku addons:upgrade ' + example + ' ' + addon + ':' + plan)}
${app ? '' : 'Alternatively, specify an app to filter by with ' + color.blue('--app')}
${color.cyan('https://devcenter.heroku.com/articles/managing-add-ons')}`
  }

  protected buildNoPlanError(addon: string): string {
    return `Error: No plan specified.
You need to specify a plan to move ${color.addon(addon)} to.
For example: ${color.blue('heroku addons:upgrade heroku-redis:premium-0')}
${color.cyan('https://devcenter.heroku.com/articles/managing-add-ons')}`
  }

  protected getAddonPartsFromArgs(args: {addon: string, plan: string | undefined}): {addon: string, plan: string} {
    let {addon, plan} = args

    if (!plan && addon.includes(':')) {
      ([addon, plan] = addon.split(':'))
    }

    if (!plan) {
      throw new Error(this.buildNoPlanError(addon))
    }

    // ignore the service part of the plan since we can infer the service based on the add-on
    if (plan.includes(':')) {
      plan = plan.split(':')[1]
    }

    return {addon, plan}
  }

  protected async getPlans(addonServiceName: string | undefined, platform: Platform): Promise<Plan[]> {
    if (!addonServiceName) {
      return []
    }

    try {
      return (await platform.addOn.listPlans(addonServiceName)) as unknown as Plan[]
    } catch {
      return []
    }
  }

  public async run(): Promise<Required<AddOn>> {
    const ctx = await this.parse(Upgrade)
    const {args, flags: {app}} = ctx
    // called with just one argument in the form of `heroku addons:upgrade heroku-redis:hobby`
    const {addon, plan} = this.getAddonPartsFromArgs(args)

    const {platform} = createSDK(this.heroku, {extensions: [addOnExtensions]})
    let addonServiceName: string | undefined

    let updatedAddon: Required<AddOn>
    try {
      updatedAddon = await platform.addOn.upgrade(addon, plan, {
        appIdentity: app,
        onResolved(resolved) {
          addonServiceName = (resolved.addon_service as undefined | {name?: string})?.name
          const resolvedPlan = resolved.plan as undefined | {name?: string}
          const updatedPlanName = plan.includes(':') ? plan : `${addonServiceName}:${plan}`
          ux.action.start(`Changing ${color.addon(resolved.name ?? '')} on ${color.app(resolved.app.name ?? '')} from ${color.blue(resolvedPlan?.name ?? '')} to ${color.blue(updatedPlanName)}`)
        },
      }) as Required<AddOn>
    } catch (error) {
      if (error instanceof AddonAmbiguousError) {
        // eslint-disable-next-line unicorn/prefer-type-error
        throw new Error(this.buildApiErrorMessage(error.message, ctx), {cause: error})
      }

      let errorToThrow = error as Error
      if (isApiError(error)) {
        const message = error.message || ''
        if (error.statusCode === 422 && message.startsWith('Couldn\'t find either the add-on')) {
          const plans = await this.getPlans(addonServiceName, platform)
          errorToThrow = new Error(`${message}

Here are the available plans for ${color.addon(addonServiceName || '')}:
${plans.map(plan => plan.name).join('\n')}\n\nSee more plan information with ${color.blue('heroku addons:plans ' + addonServiceName)}

${color.cyan('https://devcenter.heroku.com/articles/managing-add-ons')}`, {cause: error})
        }

        ux.action.stop()
        throw errorToThrow
      }

      throw errorToThrow
    }

    ux.action.stop(`done${updatedAddon.plan?.price ? `, ${formatPriceText(updatedAddon.plan.price)}` : ''}`)
    if (updatedAddon.provision_message) {
      this.log(updatedAddon.provision_message)
    }

    return updatedAddon
  }
}
