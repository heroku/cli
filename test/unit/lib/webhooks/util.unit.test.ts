import {expect} from 'chai'

import {getWebhookType} from '../../../../src/lib/webhooks/util.js'

describe('getWebhookType', function () {
  it('returns pipeline type, identity, basePath, and display when --pipeline is given', function () {
    const result = getWebhookType({pipeline: 'randomPipeline'})
    expect(result.type).to.equal('pipeline')
    expect(result.identity).to.equal('randomPipeline')
    expect(result.basePath).to.equal('/pipelines/randomPipeline')
    // `display` may contain ANSI escape codes for color, so use `contain` instead of `equal`
    expect(result.display).to.contain('randomPipeline')
  })

  it('returns app type, identity, basePath, and display when --app is given', function () {
    const result = getWebhookType({app: 'randomApp'})
    expect(result.type).to.equal('app')
    expect(result.identity).to.equal('randomApp')
    expect(result.basePath).to.equal('/apps/randomApp')
    expect(result.display).to.contain('randomApp')
  })

  it('prefers pipeline when both --app and --pipeline are given', function () {
    const result = getWebhookType({app: 'randomApp', pipeline: 'randomPipeline'})
    expect(result.type).to.equal('pipeline')
    expect(result.identity).to.equal('randomPipeline')
  })

  it('throws when neither --app nor --pipeline is given', function () {
    expect(() => getWebhookType({})).to.throw('No app specified')
  })
})
