import type {ClearBuildpacksResult} from '@heroku/sdk/resources/platform/buildpack'

import {Command, flags as Flags} from '@heroku-cli/command'
import {buildpackExtensions} from '@heroku/sdk/extensions/platform'

import {BuildpackCommand} from '../../lib/buildpacks/buildpacks.js'
import {createSDK} from '../../lib/sdk.js'

export default class Clear extends Command {
  static description = 'clear all buildpacks set on the app'
  static flags = {
    app: Flags.app({required: true}),
    json: Flags.boolean({char: 'j', description: 'output in json format'}),
    remote: Flags.remote(),
  }

  async run(): Promise<ClearBuildpacksResult> {
    const {flags} = await this.parse(Clear)
    const {platform} = createSDK(this.heroku, {extensions: [buildpackExtensions]})
    const result = await platform.buildpack.clear(flags.app, {checkConfigVars: !flags.json})

    if (flags.json) {
      this.logJson([])
    } else {
      new BuildpackCommand().displayClear(flags.app, 'clear', 'cleared', result.configVarWarning)
    }

    return result
  }
}
