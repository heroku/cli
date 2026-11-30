import {APIClient} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'

const V3_HEADER = 'application/vnd.heroku+json; version=3'
const PIPELINES_HEADER = `${V3_HEADER}.pipelines`
const CI_HEADER = `${V3_HEADER}.ci`

export function createAppSetup(heroku: APIClient, body: {body: any}) {
  return heroku.post<Heroku.AppSetup>('/app-setups', {body})
}

export function getAppSetup(heroku: APIClient, buildId: any) {
  return heroku.get<Heroku.AppSetup>(`/app-setups/${buildId}`)
}

export function getPipelineConfigVars(heroku: APIClient, pipelineID: string) {
  return heroku.request<Heroku.ConfigVars>(`/pipelines/${pipelineID}/stage/test/config-vars`, {
    headers: {Accept: PIPELINES_HEADER},
    method: 'GET',
  })
}

export function setPipelineConfigVars(heroku: APIClient, pipelineID: string, body: Heroku.ConfigVars | Record<string, null>) {
  return heroku.request<Heroku.ConfigVars>(`/pipelines/${pipelineID}/stage/test/config-vars`, {
    body,
    headers: {Accept: PIPELINES_HEADER},
    method: 'PATCH',
    path: `/pipelines/${pipelineID}/stage/test/config-vars`,
  })
}

export async function createTestRun(heroku: APIClient, body: Heroku.TestRun) {
  const headers = {
    Accept: CI_HEADER,
  }

  return heroku.request<Heroku.TestRun>('/test-runs', {
    body,
    headers,
    method: 'POST',
  })
}

export async function getTestNodes(heroku: APIClient, testRunIdD: string) {
  return heroku.request<Heroku.TestRun>(`/test-runs/${testRunIdD}/test-nodes`, {
    headers: {
      Accept: CI_HEADER,
      Authorization: `Bearer ${heroku.auth}`,
    },
  })
}

export function updateTestRun(heroku: APIClient, id: string, body: Heroku.TestRun) {
  return heroku.request<Heroku.TestRun>(`/test-runs/${id}`, {
    body,
    headers: {
      Accept: CI_HEADER,
    },
    method: 'PATCH',
  })
}
