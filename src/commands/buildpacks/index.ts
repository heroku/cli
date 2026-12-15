import type {BuildpackListOptions} from '@heroku/sdk/resources/platform/buildpack'

import {Command, flags as Flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {buildpackExtensions} from '@heroku/sdk/extensions/platform'

import {getGeneration} from '../../lib/apps/generation.js'
import {BuildpackCommand} from '../../lib/buildpacks/buildpacks.js'
import {createSDK} from '../../lib/sdk.js'

export default class Index extends Command {
  static description = 'list the buildpacks on an app'
  static flags = {
    app: Flags.app({required: true}),
    json: Flags.boolean({char: 'j', description: 'output in json format'}),
    remote: Flags.remote(),
  }

  async run() {
    const {flags} = await this.parse(Index)
    const {platform} = createSDK(this.heroku, {extensions: [buildpackExtensions]})
    const app = await platform.app.info(flags.app)
    const generation: BuildpackListOptions['generation'] = getGeneration(app.generation) ?? 'cedar'
    const buildpacks = await platform.buildpack.list(flags.app, {generation})
    const buildpacksCommand = new BuildpackCommand()
    const isFirApp = generation === 'fir'
    if (flags.json) {
      this.logJson(buildpacksCommand.normalizeForOutput(buildpacks))
    } else if (buildpacks.length === 0) {
      this.log(`${color.app(flags.app)} has no Buildpacks.`)
    } else {
      const pluralizedBuildpacks = buildpacks.length > 1 ? 'Buildpacks' : 'Buildpack'
      let header = `${color.app(flags.app)}`
      header += isFirApp
        ? ` Cloud Native ${pluralizedBuildpacks} (from the latest release's OCI image)`
        : ` Classic ${pluralizedBuildpacks} (from the Heroku Buildpack Registry)`

      this.log(hux.styledHeader(header))
      buildpacksCommand.display(buildpacksCommand.normalizeForOutput(buildpacks), '')
    }

    return buildpacks
  }
}
