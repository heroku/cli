import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {experimentalFeatureExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import {toLegacyApiError} from '../../lib/labs-errors.js'
import {createSDK} from '../../lib/sdk.js'

function print(feature: {description: string; doc_url: string; enabled: boolean; name: string}) {
  ux.stdout(hux.styledHeader(feature.name))
  /* eslint-disable perfectionist/sort-objects */
  ux.stdout(hux.styledObject({
    Description: feature.description,
    Enabled: feature.enabled ? color.success('true') : color.failure('false'),
    Docs: feature.doc_url,
  }))
  /* eslint-enable perfectionist/sort-objects */
}

export default class LabsInfo extends Command {
  static args = {
    feature: Args.string({description: 'unique identifier or name of the account feature', required: true}),
  }
  static description = 'show feature info'
  static flags = {
    app: flags.app({required: false}),
    json: flags.boolean({description: 'display as json', required: false}),
    remote: flags.remote(),
  }
  static topic = 'labs'

  async run() {
    const {args, flags} = await this.parse(LabsInfo)
    const {platform} = createSDK(this.heroku, {extensions: [experimentalFeatureExtensions]})
    let feature
    try {
      ({feature} = await platform.experimentalFeature.info(args.feature, {appIdentity: flags.app}))
    } catch (error) {
      throw toLegacyApiError(error)
    }

    if (flags.json) {
      this.logJson(feature)
    } else {
      print(feature)
    }
  }
}
