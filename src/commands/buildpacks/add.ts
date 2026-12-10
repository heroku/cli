import {Command, flags as Flags} from '@heroku-cli/command'
import {buildpackExtensions} from '@heroku/sdk/extensions/platform'
import {Args} from '@oclif/core'

import {BuildpackCommand} from '../../lib/buildpacks/buildpacks.js'
import {createSDK} from '../../lib/sdk.js'

export default class Add extends Command {
  static args = {
    buildpack: Args.string({
      description: 'namespace/name of the buildpack',
      required: true,
    }),
  }
  static description = 'add new app buildpack, inserting into list of buildpacks if necessary'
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
    const {args, flags} = await this.parse(Add)
    const buildpackCommand = new BuildpackCommand()

    if (flags.index !== undefined) {
      buildpackCommand.validateIndex(flags.index)
    }

    const {platform} = createSDK(this.heroku, {extensions: [buildpackExtensions]})
    const buildpacks = await platform.buildpack.list(flags.app, {generation: 'cedar'})
    await buildpackCommand.validateUrlNotSet(buildpacks, args.buildpack)

    let spliceIndex: number
    if (flags.index === undefined) {
      spliceIndex = buildpacks.length
    } else {
      // eslint-disable-next-line unicorn/no-array-method-this-argument, unicorn/no-array-callback-reference
      const foundIndex = buildpackCommand.findIndex(buildpacks, flags.index)
      spliceIndex = (foundIndex === -1) ? buildpacks.length : foundIndex
    }

    const buildpackUrl = await buildpackCommand.registryNameToUrl(args.buildpack)
    const buildpackUpdates = await buildpackCommand.rethrowNoUsableUrl(() => platform.buildpack.add(flags.app, {
      buildpack: buildpackUrl,
      ...(flags.index !== undefined && {index: spliceIndex}),
      installations: buildpacks,
      originalBuildpack: args.buildpack,
      resolvedIdentity: buildpackCommand.registryUrlToName(buildpackUrl, true),
    }))
    if (flags.json) {
      this.logJson(buildpackCommand.normalizeForOutput(buildpackUpdates))
    } else {
      buildpackCommand.displayUpdate(flags.app, flags.remote || '', buildpackCommand.normalizeForOutput(buildpackUpdates), 'added')
    }

    return buildpackUpdates
  }
}
