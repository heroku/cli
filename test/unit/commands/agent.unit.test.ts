import {runCommand} from '@heroku-cli/test-utils'
import {expect} from 'chai'
import nock from 'nock'
import * as fs from 'node:fs'
import * as os from 'node:os'
import path from 'node:path'

import Agent from '../../../src/commands/agent.js'
import {awaitProcessShutdown} from '../../../src/lib/process-shutdown.js'

const DEPLOY = ['app:selected.info.read', 'app:selected.code.write', 'app:selected.dynos.write', 'app:selected.config-vars.write', 'app:selected.logs.read', 'app:selected.addons.read']

describe('agent', function () {
  let api: nock.Scope
  let dir: string
  let out: string

  beforeEach(function () {
    api = nock('https://api.heroku.com')
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-test-'))
    out = path.join(dir, 'env.json')
  })

  afterEach(function () {
    api.done()
    nock.cleanAll()
    fs.rmSync(dir, {force: true, recursive: true})
    delete process.env.HEROKU_API_TOKEN
  })

  // A child that saves the env it got, then exits with `code` (or kills itself with `signal`)
  const child = (code = 0, signal?: string) => [
    process.execPath,
    '-e',
    `require('fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify({key: process.env.HEROKU_API_KEY, token: process.env.HEROKU_API_TOKEN ?? null}));`
      + (signal ? `process.kill(process.pid, '${signal}')` : `process.exit(${code})`),
  ]

  const derive = (body: Record<string, unknown> = {}) => api
    .get('/apps/my-app')
    .reply(200, {id: 'a1', name: 'my-app'})
    .post('/oauth/authorizations', {
      apps: ['a1'], derived: true, description: `heroku agent: ${path.basename(process.execPath)}`, expires_in: 3600, scope: DEPLOY, ...body,
    })
    .reply(201, {
      access_token: {expires_in: 3600, token: 'derived-token'}, apps: [{id: 'a1', name: 'my-app'}], id: 'child-id', scope: DEPLOY,
    })

  it('runs the command with a derived token, then revokes it', async function () {
    derive()
    api.delete('/oauth/authorizations/child-id').reply(200, {})

    const {error, stderr} = await runCommand(Agent, ['--template', 'deploy', '--app', 'my-app', '--', ...child()])

    expect(error).to.be.undefined
    expect(JSON.parse(fs.readFileSync(out, 'utf8'))).to.deep.equal({key: 'derived-token', token: null})
    expect(stderr).to.contain('a token for my-app (expires in 3600s)')
    expect(stderr).to.contain('token revoked')
    expect(stderr).to.not.contain('derived-token')
  })

  it('drops HEROKU_API_TOKEN from the command\'s env', async function () {
    process.env.HEROKU_API_TOKEN = 'stale'
    derive()
    api.delete('/oauth/authorizations/child-id').reply(200, {})

    await runCommand(Agent, ['--template', 'deploy', '--app', 'my-app', '--', ...child()])

    expect(JSON.parse(fs.readFileSync(out, 'utf8')).token).to.be.null
  })

  it('sends --ttl and leaves the command\'s own flags alone', async function () {
    derive({expires_in: 60})
    api.delete('/oauth/authorizations/child-id').reply(200, {})

    const {error} = await runCommand(Agent, ['--template', 'deploy', '-a', 'my-app', '--ttl', '60', '--', ...child(), '--', '--app', 'not-ours'])

    expect(error).to.be.undefined
  })

  it('exits with the command\'s code, after revoking', async function () {
    derive()
    api.delete('/oauth/authorizations/child-id').reply(200, {})

    const {error} = await runCommand(Agent, ['--template', 'deploy', '--app', 'my-app', '--', ...child(3)])

    expect(error?.oclif?.exit).to.equal(3)
  })

  it('revokes when a signal ends the command (128 + its number)', async function () {
    derive()
    api.delete('/oauth/authorizations/child-id').reply(200, {})

    const {error} = await runCommand(Agent, ['--template', 'deploy', '--app', 'my-app', '--', ...child(0, 'SIGTERM')])

    expect(error?.oclif?.exit).to.equal(143)
  })

  it('passes a SIGTERM to heroku agent on to the command, and revokes before the CLI exits', async function () {
    derive()
    api.delete('/oauth/authorizations/child-id').reply(200, {})
    const got = path.join(dir, 'got')
    const waiting = [
      process.execPath,
      '-e',
      `require('fs').writeFileSync(${JSON.stringify(out)}, '{}');`
        + `process.on('SIGTERM', () => { require('fs').writeFileSync(${JSON.stringify(got)}, 'SIGTERM'); process.exit(0) });`
        + 'setTimeout(() => {}, 10000)',
    ]
    // Stands in for the CLI's own handler (telemetry's, in bin/run.js): it waits for the shutdown, then exits the
    // process. By then the token must be revoked.
    let revokedAtExit: Promise<boolean> | undefined
    const owner = () => {
      revokedAtExit = awaitProcessShutdown('SIGTERM').then(() => api.isDone())
    }

    process.on('SIGTERM', owner)
    try {
      const running = runCommand(Agent, ['--template', 'deploy', '--app', 'my-app', '--', ...waiting])
      // eslint-disable-next-line no-await-in-loop -- wait for the command to start
      for (let i = 0; i < 100 && !fs.existsSync(out); i++) await new Promise(r => {
        setTimeout(r, 50)
      })
      process.emit('SIGTERM', 'SIGTERM')
      const {stderr} = await running

      expect(await revokedAtExit).to.equal(true)
      expect(fs.readFileSync(got, 'utf8')).to.equal('SIGTERM')
      expect(stderr).to.contain('token revoked')
    } finally {
      process.off('SIGTERM', owner)
    }
  })

  it('revokes when the command can\'t start', async function () {
    derive({description: 'heroku agent: no-such-command-e4'})
    api.delete('/oauth/authorizations/child-id').reply(200, {})

    const {error} = await runCommand(Agent, ['--template', 'deploy', '--app', 'my-app', '--', 'no-such-command-e4'])

    expect(error?.message).to.contain('ENOENT')
  })

  it('names the token to revoke when revoking fails', async function () {
    derive()
    api.delete('/oauth/authorizations/child-id').reply(500, {id: 'internal', message: 'boom'})

    const {stderr} = await runCommand(Agent, ['--template', 'deploy', '--app', 'my-app', '--', ...child()])

    expect(stderr).to.contain('heroku authorizations:revoke child-id')
  })

  it('needs a command after --', async function () {
    const {error} = await runCommand(Agent, ['--template', 'deploy', '--app', 'my-app'])
    expect(error?.message).to.contain('Name the command after --')
  })

  it('needs scopes', async function () {
    const {error} = await runCommand(Agent, ['--', 'true'])
    expect(error?.message).to.contain('Name the scopes with --template or --scope')
  })

  it('caps --ttl at a day', async function () {
    const {error} = await runCommand(Agent, ['--scope', 'read', '--ttl', '86401', '--', 'true'])
    expect(error?.message).to.contain('86400')
  })

  it('passes api\'s refusal through, and runs nothing', async function () {
    api
      .post('/oauth/authorizations', {
        derived: true, description: 'heroku agent: true', expires_in: 3600, scope: ['global'],
      })
      .reply(422, {id: 'invalid_params', message: 'A derived authorization can only be narrower than this token'})

    const {error} = await runCommand(Agent, ['--scope', 'global', '--', 'true'])

    expect(error?.message).to.contain('can only be narrower')
  })
})
