import type {HerokuSDK} from '@heroku/sdk'
import type {PipelineCouplingCreateOpts} from '@heroku/types/3.sdk'

import {Command, flags} from '@heroku-cli/command'
import {StageCompletion} from '@heroku-cli/command/lib/completions.js'
import * as color from '@heroku/heroku-cli-util/color'
import {pipelineExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import {lazyModuleLoader} from '../../lib/lazy-module-loader.js'
import disambiguate from '../../lib/pipelines/disambiguate.js'
import infer from '../../lib/pipelines/infer.js'
import {inferrableStageNames as stageNames} from '../../lib/pipelines/stages.js'
import {createSDK} from '../../lib/sdk.js'

export default class PipelinesAdd extends Command {
  static args = {
    pipeline: Args.string({
      description: 'name of pipeline',
      required: true,
    }),
  }
  static description = `add this app to a pipeline
The app and pipeline names must be specified.
The stage of the app will be guessed based on its name if not specified.`
  static examples = [
    color.command('heroku pipelines:add my-pipeline -a my-app -s production'),
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
    stage: flags.string({
      char: 's',
      completion: StageCompletion,
      description: 'stage of first app in pipeline',
    }),
  }

  async run(): Promise<Awaited<ReturnType<HerokuSDK['platform']['pipelineCoupling']['create']>>> {
    const inquirer = await lazyModuleLoader.loadInquirer()

    const {args, flags} = await this.parse(PipelinesAdd)
    const {app} = flags
    const {platform} = createSDK(this.heroku, {extensions: [pipelineExtensions]})

    let stage
    const guesses = infer(app)
    const questions = []

    const pipeline = await disambiguate(this.heroku, args.pipeline, platform)

    if (flags.stage) {
      stage = flags.stage
    } else {
      questions.push({
        choices: stageNames,
        default: guesses[1],
        message: `Stage of ${app}`,
        name: 'stage',
        type: 'list',
      })
    }

    const answers: any = await inquirer.prompt(questions)
    if (answers.stage) stage = answers.stage

    ux.action.start(`Adding ${color.app(app)} to ${color.pipeline(pipeline.name || '')} pipeline as ${stage}`)
    const coupling = await platform.pipelineCoupling.create({app, pipeline: pipeline.id!, stage: stage as PipelineCouplingCreateOpts['stage']})
    ux.action.stop()
    return coupling
  }
}
