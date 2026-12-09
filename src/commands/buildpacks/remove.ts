import type {RemoveBuildpackResult} from '@heroku/sdk/resources/platform/buildpack'

import {Command, flags as Flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {buildpackExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import {BuildpackCommand} from '../../lib/buildpacks/buildpacks.js'
import {createSDK} from '../../lib/sdk.js'

export default class Remove extends Command {
  static args = {
    buildpack: Args.string({
      description: 'namespace/name of the buildpack',
    }),
  }
  static description = 'remove a buildpack set on the app'
  static flags = {
    app: Flags.app({required: true}),
    index: Flags.integer({
      char: 'i',
      description: 'the 1-based index of the URL to remove from the list of URLs',
    }),
    json: Flags.boolean({char: 'j', description: 'output in json format'}),
    remote: Flags.remote(),
  }

  async run(): Promise<RemoveBuildpackResult> {
    const {args, flags} = await this.parse(Remove)
    const buildpackCommand = new BuildpackCommand()

    if (flags.index !== undefined) buildpackCommand.validateIndex(flags.index)

    if (flags.index !== undefined && args.buildpack) {
      ux.error('Please choose either index or Buildpack, but not both.', {exit: 1})
    }

    if (flags.index === undefined && !args.buildpack) {
      ux.error('Usage: heroku buildpacks:remove [BUILDPACK_URL]. Must specify a buildpack to remove, either by index or URL.')
    }

    const {platform} = createSDK(this.heroku, {extensions: [buildpackExtensions]})
    const buildpacks = await platform.buildpack.list(flags.app, {generation: 'cedar'})
    if (buildpacks.length === 0) {
      ux.error(`No buildpacks were found. Next release on ${color.app(flags.app)} will detect buildpack normally.`, {exit: 1})
    }

    let spliceIndex: number
    if (flags.index === undefined) {
      spliceIndex = await buildpackCommand.findUrl(buildpacks, args.buildpack as string)
    } else {
      buildpackCommand.validateIndexInRange(buildpacks, flags.index)
      // eslint-disable-next-line unicorn/no-array-method-this-argument
      spliceIndex = await buildpackCommand.findIndex(buildpacks, flags.index)
    }

    if (spliceIndex === -1) {
      ux.error('Buildpack not found. Nothing was removed.', {exit: 1})
    }

    const result = await buildpackCommand.rethrowNoUsableUrl(buildpacks, spliceIndex, () => platform.buildpack.remove(flags.app, {
      checkConfigVars: !flags.json,
      index: spliceIndex,
      installations: buildpacks,
    }))

    if (!result.cleared) {
      if (flags.json) {
        this.logJson(buildpackCommand.normalizeForOutput(result.installations))
      } else {
        buildpackCommand.displayUpdate(flags.app, flags.remote || '', buildpackCommand.normalizeForOutput(result.installations), 'removed')
      }
    } else if (flags.json) {
      this.logJson([])
    } else {
      buildpackCommand.displayClear(flags.app, 'remove', 'removed', result.configVarWarning)
    }

    return result
  }
}
