import type {AccountWithDelinquency, BeforeExperimentalFeatureMutation} from '@heroku/sdk/extensions/platform'
import type {Command} from '@oclif/core'

import {color} from '@heroku/heroku-cli-util'
import {ux} from '@oclif/core'

import {warnDelinquency} from '../delinquency.js'

/**
 * Builds the `beforeMutation` hook for labs:enable and labs:disable. The SDK reads the account and its
 * delinquency before calling the hook, so the hook only warns about delinquency and starts the spinner.
 */
export function labsSpinner({app, command, feature, verb}: {
  app: string | undefined
  command: Pick<Command, 'warn'>
  feature: string
  verb: 'Disabling' | 'Enabling'
}): BeforeExperimentalFeatureMutation {
  return (resolved, details?: AccountWithDelinquency) => {
    if (resolved.scope === 'app') {
      ux.action.start(`${verb} ${color.name(feature)} for ${color.app(app ?? '')}`)
      return
    }

    if (details) warnDelinquency(command, 'account', details.delinquency)
    const label = details?.account.email ? color.user(details.account.email) : 'your account'
    ux.action.start(`${verb} ${color.name(feature)} for ${label}`)
  }
}
