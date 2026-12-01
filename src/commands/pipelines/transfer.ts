import type {HerokuSDK} from '@heroku/sdk'

import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {pipelineCouplingExtensions, pipelineExtensions} from '@heroku/sdk/extensions/platform'
import {Args, ux} from '@oclif/core'

import disambiguate from '../../lib/pipelines/disambiguate.js'
import renderPipeline from '../../lib/pipelines/render-pipeline.js'
import {createSDK} from '../../lib/sdk.js'

async function getTeamOwner(platform: HerokuSDK['platform'], name: string) {
  const team = await platform.team.info(name)
  return {id: team.id, type: 'team'}
}

async function getAccountOwner(platform: HerokuSDK['platform'], name: string) {
  const account = await platform.account.infoByUser(name)
  return {id: account.id, type: 'user'}
}

function getOwner(platform: HerokuSDK['platform'], name: string) {
  return getTeamOwner(platform, name)
    .catch(() => getAccountOwner(platform, name))
    .catch(() => {
      throw new Error(`Cannot find a team or account for "${name}"`)
    })
}

export default class PipelinesTransfer extends Command {
  static args = {
    owner: Args.string({
      description: 'the owner to transfer the pipeline to',
      required: true,
    }),
  }
  static description = 'transfer ownership of a pipeline'
  static examples = [
    color.command('heroku pipelines:transfer admin@example.com -p my-pipeline'),
    color.command('heroku pipelines:transfer admin-team -p my-pipeline'),
  ]
  static flags = {
    confirm: flags.string({char: 'c'}),
    pipeline: flags.pipeline({required: true}),
  }

  async run() {
    const {args, flags} = await this.parse(PipelinesTransfer)
    const {platform} = createSDK(this.heroku, {extensions: [pipelineCouplingExtensions, pipelineExtensions]})
    const pipeline = await disambiguate(this.heroku, flags.pipeline, platform)
    const newOwner = await getOwner(platform, args.owner)
    const apps = await platform.pipelineCoupling.listApps(pipeline.id!)
    const displayType = newOwner.type === 'user' ? 'account' : newOwner.type
    let confirmName = flags.confirm

    if (!confirmName) {
      await renderPipeline(this.heroku, pipeline, apps, undefined, platform)
      ux.stdout('')
      ux.warn(`This will transfer ${color.pipeline(pipeline.name!)} and all of the listed apps to the ${args.owner} ${displayType}`)
      ux.warn(`to proceed, type ${color.pipeline(pipeline.name!)} or re-run this command with ${color.info('--confirm')} ${pipeline.name}`)
      confirmName = await hux.prompt('', {})
    }

    if (confirmName !== pipeline.name) {
      ux.warn(`Confirmation did not match ${color.pipeline(pipeline.name!)}. Aborted.`)
      return
    }

    ux.action.start(`Transferring ${color.pipeline(pipeline.name!)} pipeline to the ${args.owner} ${displayType}`)
    const transfer = await platform.pipelineTransfer.create({new_owner: newOwner, pipeline: {id: pipeline.id}})
    ux.action.stop()
    return transfer
  }
}
