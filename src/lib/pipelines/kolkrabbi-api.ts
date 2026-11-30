import {HTTP} from '@heroku/http-call'

const KOLKRABBI_BASE_URL = 'https://kolkrabbi.heroku.com'

export default class KolkrabbiApi {
  getToken: () => any
  version: any

  constructor(version: any, getToken: () => any) {
    this.version = version
    this.getToken = getToken
  }

  getPipelineRepository(pipeline: any) {
    return this.request(`/pipelines/${pipeline}/repository`, {
      method: 'GET',
    })
  }

  request(url: string, options: any = {}) {
    options.headers = {
      Authorization: `Bearer ${this.getToken()}`,
      'User-Agent': this.version,
    }

    if (['DELETE', 'PATCH', 'POST'].includes(options.method)) {
      options.headers['Content-type'] = 'application/json'
    }

    return HTTP.request(KOLKRABBI_BASE_URL + url, options).then((res: any) => res.body)
  }
}
