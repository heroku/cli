import type {HerokuSDK} from '@heroku/sdk'

import {Command} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {pipelineExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import disambiguate from '../../lib/pipelines/disambiguate.js'
import {createSDK} from '../../lib/sdk.js'

export default class PipelinesRename extends Command {
  /* eslint-disable perfectionist/sort-objects */
  // the order of args is important for the command to work
  // TODO: change pipeline to be a flag, which would be consistent with apps:rename
  static args = {
    pipeline: Args.string({
      description: 'name of pipeline to rename',
      required: true,
    }),
    name: Args.string({
      description: 'new name of pipeline',
      required: true,
    }),
  }
  /* eslint-enable perfectionist/sort-objects */
  static description = 'rename a pipeline'
  static examples = [
    color.command('heroku pipelines:rename my-pipeline new-pipeline-name'),
  ]

  async run(): Promise<Awaited<ReturnType<HerokuSDK['platform']['pipeline']['update']>>> {
    const {args} = await this.parse(PipelinesRename)
    const {platform} = createSDK(this.heroku, {extensions: [pipelineExtensions]})

    const pipeline = await disambiguate(this.heroku, args.pipeline, platform)

    ux.action.start(`Renaming ${color.pipeline(pipeline.name!)} pipeline to ${color.info(args.name)}`)

    const renamedPipeline = await platform.pipeline.update(pipeline.id!, {
      name: args.name,
    })

    ux.action.stop()
    return renamedPipeline
  }
}
