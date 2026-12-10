import {Command, flags as Flags} from '@heroku-cli/command'
import {buildpackExtensions} from '@heroku/sdk/extensions/platform'
import {Args} from '@oclif/core'

import {BuildpackCommand} from '../../lib/buildpacks/buildpacks.js'
import {createSDK} from '../../lib/sdk.js'

export default class Set extends Command {
  static args = {
    buildpack: Args.string({
      description: 'namespace/name of the buildpack',
      required: true,
    }),
  }
  static description: 'set new app buildpack, overwriting into list of buildpacks if necessary'
  static flags = {
    app: Flags.app({required: true}),
    index: Flags.integer({
      char: 'i',
      description: 'the 1-based index of the URL in the list of URLs',
    }),
    json: Flags.boolean({char: 'j', description: 'output in json format'}),
    remote: Flags.remote(),
  }

  async run() {
    const {args, flags} = await this.parse(Set)

    const buildpackCommand = new BuildpackCommand()
    if (flags.index !== undefined && (Number.isNaN(flags.index) || flags.index < 1)) {
      this.error('Invalid index. Must be greater than 0.')
    }

    const {platform} = createSDK(this.heroku, {extensions: [buildpackExtensions]})
    const buildpacks = await platform.buildpack.list(flags.app, {generation: 'cedar'})

    await buildpackCommand.validateUrlNotSet(buildpacks, args.buildpack)

    let spliceIndex: number
    if (flags.index === undefined) {
      spliceIndex = 0
    } else {
      // eslint-disable-next-line unicorn/no-array-method-this-argument, unicorn/no-array-callback-reference
      const foundIndex = buildpackCommand.findIndex(buildpacks, flags.index)
      spliceIndex = (foundIndex === -1) ? buildpacks.length : foundIndex
    }

    const buildpackUrl = await buildpackCommand.registryNameToUrl(args.buildpack)
    const buildpackUpdates = await buildpackCommand.rethrowNoUsableUrl(() => platform.buildpack.set(flags.app, {
      buildpack: buildpackUrl,
      index: spliceIndex,
      installations: buildpacks,
      originalBuildpack: args.buildpack,
      resolvedIdentity: buildpackCommand.registryUrlToName(buildpackUrl, true),
    }))
    if (flags.json) {
      this.logJson(buildpackCommand.normalizeForOutput(buildpackUpdates))
    } else {
      buildpackCommand.displayUpdate(flags.app, flags.remote || '', buildpackCommand.normalizeForOutput(buildpackUpdates), 'set')
    }

    return buildpackUpdates
  }
}
