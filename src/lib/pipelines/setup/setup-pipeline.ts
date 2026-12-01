import type {HerokuSDK} from '@heroku/sdk'
import type {AppLinkUpdateOpts, PipelineRepositoryUpdateOpts} from '@heroku/types/repositories'

import {ux} from '@oclif/core/ux'

type SetupAppLinkUpdateOpts = Omit<AppLinkUpdateOpts, 'pull_requests'> & {
  pull_requests?: AppLinkUpdateOpts['pull_requests'] & {
    auto_deploy?: boolean;
    auto_destroy?: boolean;
    enabled?: boolean;
  };
}

export default function setupPipeline(repositories: HerokuSDK['repositories'], app: string, settings: SetupAppLinkUpdateOpts, pipelineID: string, ciSettings: PipelineRepositoryUpdateOpts = {}) {
  const appLink = repositories.appLink.update(app, settings)
  const ciUpdate = ciSettings.ci ? repositories.pipelineRepository.update(pipelineID, ciSettings) : undefined

  return Promise.all([appLink, ciUpdate]).then(([appLink]) => appLink, error => {
    ux.error(error.body?.message || error.message)
  })
}
