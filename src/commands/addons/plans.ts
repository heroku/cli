import {Command} from '@heroku-cli/command'
import {hux} from '@heroku/heroku-cli-util'
import {addOnExtensions} from '@heroku/sdk/extensions/platform'
import {Plan} from '@heroku/types/3.sdk'
import {Args} from '@oclif/core'
import printf from 'printf'

import {formatPrice} from '../../lib/addons/util.js'
import {createSDK} from '../../lib/sdk.js'

export default class Plans extends Command {
  static args = {
    service: Args.string({description: 'unique identifier or globally unique name of the add-on', required: true}),
  }
  static description = 'list all available plans for an add-on service'
  static enableJsonFlag = true
  static topic = 'addons'

  public async run(): Promise<Plan[]> {
    const {args} = await this.parse(Plans)
    const {service} = args
    const {platform} = createSDK(this.heroku, {extensions: [addOnExtensions]})
    const plans = await platform.addOn.listPlans(service)
    // Contract plans list last in the table; --json keeps the SDK's price order.
    const sorted = [...plans].sort((a, b) => {
      const contractDelta = Number(a.price?.contract ?? false) - Number(b.price?.contract ?? false)
      if (contractDelta !== 0) return contractDelta
      return (a.price?.cents ?? 0) - (b.price?.cents ?? 0)
    })
    /* eslint-disable perfectionist/sort-objects */
    this.log(hux.table(sorted, {
      default: {
        header: ' ', // <- This space is necessary to prevent the table header from rendering as "default"
        get: (plan: any) => plan.default ? 'default' : '',
      },
      name: {
        header: 'Slug',
      },
      human_name: {
        header: 'Name',
      },
      price: {
        header: 'Price',
        get: (plan: any) => formatPrice({price: plan.price, hourly: true}),
      },
      max_price: {
        header: 'Max Price',
        get: (plan: any) => plan.price.metered ? this.printMeteredPricingURL(service) : formatPrice({price: plan.price, hourly: false}),
      },
    }))
    /* eslint-enable perfectionist/sort-objects */

    return plans
  }

  private printMeteredPricingURL(service: string): any {
    return printf(`https://elements.heroku.com/addons/${service}#pricing`)
  }
}
