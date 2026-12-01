import * as Heroku from '@heroku-cli/schema'
import {hux} from '@heroku/heroku-cli-util'
import * as color from '@heroku/heroku-cli-util/color'
import {HTTPError} from '@heroku/http-call'
import printf from 'printf'

/**
 * Run `fn`, and if the API answers `confirmation_required`, confirm against `app` and retry.
 * With `json`, never prompts: throws unless `confirm` already matches `app`.
 */
export const trapConfirmationRequired = async <T> (
  app: string,
  confirm: string | undefined,
  fn: (confirmed?: string) => Promise<T>,
  {json = false}: {json?: boolean} = {},
) => {
  try {
    return await fn(confirm)
  } catch (error) {
    if (!isHttpError(error) || error.body?.id !== 'confirmation_required') {
      throw error
    }

    await hux.confirmCommand({
      comparison: app, confirmation: confirm, json, warningMessage: error.body.message,
    })
    return fn(app)
  }
}

function isHttpError(error: unknown): error is HTTPError {
  return Boolean(error) && error instanceof Error && Reflect.has(error as object, 'body')
}

// This function assumes that price.cents will reflect price per month.
// If the API returns any unit other than month
// this function will need to be updated.
export const formatPrice = function ({hourly, price}: {hourly?: boolean, price: Heroku.AddOn['price'] | number}) {
  if (!price) return
  if (price.contract) return 'contract'
  if (price.metered) return 'metered'
  if (price.cents === 0) return 'free'

  // we are using a standardized 720 hours/month
  if (hourly) return `~$${((price.cents / 100) / 720).toFixed(3)}/hour`

  const fmt = price.cents % 100 === 0 ? '$%.0f/%s' : '$%.02f/%s'
  return printf(fmt, price.cents / 100, price.unit)
}

export const formatPriceText = function (price: Heroku.AddOn['price']) {
  const priceHourly = formatPrice({hourly: true, price})
  const priceMonthly = formatPrice({hourly: false, price})
  if (!priceHourly) return ''
  if (priceHourly === 'free' || priceHourly === 'contract' || priceHourly === 'metered') return `${color.info(priceHourly)}`

  return `${color.info(priceHourly)} (max ${priceMonthly})`
}

export const grandfatheredPrice = function (addon: Heroku.AddOn) {
  const price = addon.plan?.price
  return {
    ...price,
    cents: addon.billed_price?.cents,
    contract: addon.billed_price?.contract,
  }
}

export const formatState = function (state: string) {
  switch (state) {
    case 'deprovisioned': {
      state = 'errored'
      break
    }

    case 'deprovisioning': {
      state = 'destroying'
      break
    }

    case 'provisioned': {
      state = 'created'
      break
    }

    case 'provisioning': {
      state = 'creating'
      break
    }

    default: {
      state = ''
      break
    }
  }

  return state
}
