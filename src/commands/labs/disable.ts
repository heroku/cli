import {Command, flags} from '@heroku-cli/command'
import {accountExtensions, experimentalFeatureExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import {labsSpinner} from '../../lib/labs-spinner.js'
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

    await platform.experimentalFeature.disable(args.feature, {
      appIdentity: flags.app,
      beforeMutation: labsSpinner({
        app: flags.app,
        command: this,
        feature: args.feature,
        getAccount: () => platform.account.getWithDelinquency(),
        verb: 'Disabling',
      }),
    })

    ux.action.stop()
  }
}
