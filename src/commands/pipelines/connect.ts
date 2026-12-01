import type {HerokuSDK} from '@heroku/sdk'

import {Command, flags} from '@heroku-cli/command'
import * as color from '@heroku/heroku-cli-util/color'
import {Args, ux} from '@oclif/core'

import GitHubAPI from '../../lib/pipelines/github-api.js'
import getGitHubToken from '../../lib/pipelines/setup/get-github-token.js'
import getNameAndRepo from '../../lib/pipelines/setup/get-name-and-repo.js'
import getRepo from '../../lib/pipelines/setup/get-repo.js'
import {nameAndRepo} from '../../lib/pipelines/setup/validate.js'
import {createSDK} from '../../lib/sdk.js'

export default class Connect extends Command {
  static args = {
    name: Args.string({
      description: 'name of pipeline',
      required: true,
    }),
  }
  static description = 'connect a GitHub repo to an existing pipeline'
  static examples = [
    color.command('heroku pipelines:connect my-pipeline -r githuborg/reponame'),
  ]
  static flags = {
    repo: flags.string({
      char: 'r',
      description: 'the GitHub repository to connect to',
      name: 'repo',
      required: true,
    }),
  }

  async run() {
    const {args, flags} = await this.parse(Connect)

    const combinedInputs = {
      name: args.name,
      repo: flags.repo,
    }

    const errors = nameAndRepo({repo: flags.repo})

    if (errors.length > 0) {
      this.error(errors.join(', '))
      return
    }

    const sdk: HerokuSDK = createSDK(this.heroku)
    const {platform, repositories} = sdk
    const github = new GitHubAPI(this.config.userAgent, await getGitHubToken(repositories))

    const {
      name: pipelineName,
      repo: repoName,
    } = await getNameAndRepo(combinedInputs)

    const repo = await getRepo(github, repoName)

    const pipeline = await platform.pipeline.info(pipelineName)

    ux.action.start('Linking to repo')
    const link = await repositories.pipelineRepository.create(pipeline.id!, {repository: repo.id})
    ux.action.stop()
    return link
  }
}
