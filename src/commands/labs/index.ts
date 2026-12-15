import type {AccountFeature, AppFeature} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {experimentalFeatureExtensions} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core/ux'

import {warnDelinquency} from '../../lib/delinquency.js'
import {toLegacyApiError} from '../../lib/labs-errors.js'
import {createSDK} from '../../lib/sdk.js'

export default class LabsIndex extends Command {
  static description = 'list experimental features'
  static flags = {
    app: flags.app({required: false}),
    json: flags.boolean({description: 'display as json', required: false}),
    remote: flags.remote(),
  }
  static topic = 'labs'

  async run() {
    const {flags} = await this.parse(LabsIndex)
    const {platform} = createSDK(this.heroku, {extensions: [experimentalFeatureExtensions]})

    // JSON keeps the raw API arrays in API order; human output is filtered and sorted by the SDK.
    let listing
    try {
      listing = await platform.experimentalFeature.list({
        appIdentity: flags.app,
        includeDelinquency: true,
        raw: flags.json,
      })
    } catch (error) {
      throw toLegacyApiError(error)
    }

    const {appFeatures, currentUser, delinquency, userFeatures} = listing
    warnDelinquency(this, 'account', delinquency ?? null)

    if (flags.json) {
      // app is always present in the JSON object; null when no app was given.
      printJSON({app: appFeatures ?? null, user: userFeatures})
    } else {
      this.log(hux.styledHeader(`User Features ${color.user(currentUser.email!)}`))
      printFeatures(userFeatures)
      if (appFeatures) {
        ux.stdout()
        this.log(hux.styledHeader(`App Features ${color.app(flags.app!)}`))
        printFeatures(appFeatures)
      }
    }
  }
}

function printFeatures(features: AccountFeature[] | AppFeature[]) {
  const longest = Math.max(...features.map((f: AccountFeature | AppFeature) => (f.name || '').length))
  for (const f of features) {
    let line = `${f.enabled ? '[+]' : '[ ]'} ${f.name?.padEnd(longest) ?? ''}`
    if (f.enabled) line = color.success(line)
    line = `${line}  ${f.description}`
    ux.stdout(line)
  }
}

function printJSON(features: {app: AppFeature[] | null, user: AccountFeature[]}) {
  ux.stdout(JSON.stringify(features, null, 2))
}
