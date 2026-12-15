import type {BeforeExperimentalFeatureMutation} from '@heroku/sdk/extensions/platform'
import type {Command} from '@oclif/core'

import {color} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core'

import {warnDelinquency} from './delinquency.js'

type AccountRead = {
  account: {email?: null | string}
  delinquency: Parameters<typeof warnDelinquency>[2]
}

/**
 * Builds the `beforeMutation` hook for labs:enable and labs:disable. It labels the spinner with the
 * account email or the app name. A failed account read only affects the label, so it warns and uses
 * "your account". An aborted read is rethrown.
 */
export function labsSpinner({app, command, feature, getAccount, verb}: {
  app: string | undefined
  command: Pick<Command, 'warn'>
  feature: string
  getAccount: () => Promise<AccountRead>
  verb: 'Disabling' | 'Enabling'
}): BeforeExperimentalFeatureMutation {
  return async resolved => {
    if (resolved.scope === 'app') {
      if (!app) throw new Error('app-scoped feature resolved without --app')
      ux.action.start(`${verb} ${color.name(feature)} for ${color.app(app)}`)
      return
    }

    let label = 'your account'
    try {
      const {account, delinquency} = await getAccount()
      warnDelinquency(command, 'account', delinquency)
      label = account.email || label
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      const message = error instanceof Error && error.message ? error.message : 'Unknown error.'
      command.warn(`Couldn't look up your account; continuing. ${message}`)
    }

    ux.action.start(`${verb} ${color.name(feature)} for ${color.user(label)}`)
  }
}
