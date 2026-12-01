import type {HerokuSDK} from '@heroku/sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {pipelineCouplingExtensions} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core/ux'

import {createSDK} from '../../lib/sdk.js'

export default class PipelinesRemove extends Command {
  static description = 'remove this app from its pipeline'
  static examples = [
    color.command('heroku pipelines:remove -a my-app'),
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }

  async run(): Promise<Awaited<ReturnType<HerokuSDK['platform']['pipelineCoupling']['delete']>> | undefined> {
    const {flags: {app}} = await this.parse(PipelinesRemove)
    const {platform} = createSDK(this.heroku, {extensions: [pipelineCouplingExtensions]})

    ux.action.start(`Removing ${color.app(app)}`)
    const coupling = await platform.pipelineCoupling.removeByApp(app)
    ux.action.stop()
    return coupling
  }
}
