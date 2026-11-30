import type {HerokuSDK} from '@heroku/sdk'
import type {pipelineExtensions} from '@heroku/sdk/extensions/platform'
import type {Pipeline} from '@heroku/types/3.sdk'

import {APIClient} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {PipelineAmbiguousError, PipelineNotFoundError} from '@heroku/sdk/resources/platform/pipeline'
import {Errors} from '@oclif/core'
import inquirer from 'inquirer'

import {createSDK} from '../sdk.js'
import {uuidValidate} from '../utils/uuid-validate.js'

export type ResolverPlatform = HerokuSDK<readonly [typeof pipelineExtensions]>['platform']

async function choosePipeline<T extends Heroku.Pipeline | Pipeline>(pipelineIDOrName: string, pipelines: T[]): Promise<T> {
  const choices = pipelines.map(x => ({
    name: new Date(x.created_at!).toString(),
    value: x,
  }))

  const questions = [{
    choices,
    message: `Which ${pipelineIDOrName} pipeline?`,
    name: 'pipeline',
    type: 'list',
  }]

  const answers = await inquirer.prompt<{pipeline?: T}>(questions)
  if (!answers.pipeline) {
    throw new Errors.CLIError('Must pick a pipeline')
  }

  return answers.pipeline
}

export default function disambiguate(heroku: APIClient, pipelineIDOrName: string): Promise<Heroku.Pipeline>
export default function disambiguate(heroku: APIClient, pipelineIDOrName: string, platform: ResolverPlatform): Promise<Pipeline>
export default async function disambiguate(heroku: APIClient, pipelineIDOrName: string, platform?: ResolverPlatform): Promise<Heroku.Pipeline | Pipeline> {
  if (uuidValidate(pipelineIDOrName)) {
    return (platform ?? createSDK(heroku).platform).pipeline.info(pipelineIDOrName)
  }

  if (platform) {
    try {
      return await platform.pipeline.resolve(pipelineIDOrName, {
        clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
      })
    } catch (error) {
      if (error instanceof PipelineNotFoundError) {
        // eslint-disable-next-line unicorn/prefer-type-error -- preserve the legacy CLI error class and message.
        throw new Error('Pipeline not found')
      }

      if (error instanceof PipelineAmbiguousError) {
        return choosePipeline(pipelineIDOrName, error.matches)
      }

      throw error
    }
  }

  const {body: pipelines} = await heroku.request<Heroku.Pipeline[]>(`/pipelines?eq[name]=${pipelineIDOrName}`, {
    headers: {Accept: 'application/vnd.heroku+json; version=3.pipelines'},
    method: 'GET',
  })

  if (pipelines.length === 0) {
    throw new Error('Pipeline not found')
  }

  return pipelines.length === 1 ? pipelines[0] : choosePipeline(pipelineIDOrName, pipelines)
}
