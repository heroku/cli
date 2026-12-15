import {Command, flags} from '@heroku-cli/command'
import {color} from '@heroku/heroku-cli-util'
import {accountExtensions, experimentalFeatureExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import {resolveAccountLabel} from '../../lib/labs-account-label.js'
import {toLegacyApiError} from '../../lib/labs-errors.js'
import {createSDK} from '../../lib/sdk.js'

export default class LabsDisable extends Command {
  static args = {
    feature: Args.string({description: 'unique identifier or name of the account feature', required: true}),
  }
  static description = 'disables an experimental feature'
  static flags = {
    app: flags.app(),
    remote: flags.remote(),
  }

  async run() {
    const {args, flags} = await this.parse(LabsDisable)
    const {platform} = createSDK(this.heroku, {extensions: [experimentalFeatureExtensions, accountExtensions]})

    try {
      await platform.experimentalFeature.disable(args.feature, {
        appIdentity: flags.app,
        beforeMutation: async resolved => {
          if (resolved.scope === 'account') {
            const label = await resolveAccountLabel(
              this,
              () => platform.account.getWithDelinquency(),
              'your account',
            )
            ux.action.start(`Disabling ${color.name(args.feature)} for ${color.user(label)}`)
          } else {
            ux.action.start(`Disabling ${color.name(args.feature)} for ${color.app(flags.app ?? '')}`)
          }
        },
      })
    } catch (error) {
      throw toLegacyApiError(error)
    }

    ux.action.stop()
  }
}
