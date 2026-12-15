import {Config} from '@oclif/core'
import {expect} from 'chai'
import {spawn} from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs'
import http from 'node:http'
import {type AddressInfo} from 'node:net'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

import {
  herokulyticsConfigFields, type HerokulyticsConfigFields,
} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {
  handOffPayload, MAX_ENV_PAYLOAD_LENGTH, payloadDir, STALE_PAYLOAD_FILE_MS, type WorkerEnvelope,
} from '../../../src/lib/analytics-telemetry/worker-handoff.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI_ROOT = path.resolve(__dirname, '../../..')
const WORKER = path.join(CLI_ROOT, 'dist/lib/analytics-telemetry/telemetry-worker.js')
const {version: CLI_VERSION} = JSON.parse(readFileSync(path.join(CLI_ROOT, 'package.json'), 'utf8')) as {version: string}
const INSTALL_ID = 'telemetry-worker-test-install'

interface SentEvent {
  event: string
  properties: Record<string, unknown>
}

/**
 * A local stand-in for the Herokulytics endpoint, so the worker never sends
 * to a real collector. It records the events it receives.
 */
async function startSink(): Promise<{close: () => Promise<void>; events: SentEvent[]; url: string}> {
  const events: SentEvent[] = []
  // A payload handed over in a file is large, and so is its request URL.
  const server = http.createServer({maxHeaderSize: 1024 * 1024}, (req, res) => {
    const data = new URL(req.url!, 'http://localhost').searchParams.get('data')
    if (data) events.push(JSON.parse(Buffer.from(data, 'base64').toString('utf8')) as SentEvent)
    res.end('{}')
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const {port} = server.address() as AddressInfo
  return {
    close: () => new Promise(resolve => {
      server.close(() => resolve())
    }),
    events,
    url: `http://127.0.0.1:${port}/hamurai`,
  }
}

function runWorker(args: string[], env: NodeJS.ProcessEnv): Promise<null | number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WORKER, ...args], {env, stdio: 'ignore'})
    child.on('error', reject)
    child.on('exit', code => resolve(code))
  })
}

function herokulyticsEnvelope(id: string, config: HerokulyticsConfigFields): string {
  const envelope: WorkerEnvelope = {
    cliVersion: CLI_VERSION,
    payload: {_type: 'herokulytics', Command: {id, plugin: {name: 'heroku', version: CLI_VERSION}}, config},
  }
  return JSON.stringify(envelope)
}

describe('telemetry worker', function () {
  this.timeout(30_000)
  let sink: Awaited<ReturnType<typeof startSink>>
  let tmpDir: string
  let dataDir: string
  let workerEnv: NodeJS.ProcessEnv
  let cliFields: HerokulyticsConfigFields
  let fields: HerokulyticsConfigFields

  before(async function () {
    if (!existsSync(WORKER)) throw new Error(`${WORKER} is missing; run npm run build`)
    // The fields the prerun hook copies from the CLI's loaded config.
    cliFields = herokulyticsConfigFields(await Config.load(CLI_ROOT))
  })

  beforeEach(async function () {
    sink = await startSink()
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'telemetry-worker-test-'))
    const home = path.join(tmpDir, 'home')
    dataDir = path.join(tmpDir, 'data')
    mkdirSync(home)
    mkdirSync(dataDir)
    writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({install: INSTALL_ID, schema: 1, skipAnalytics: false}))

    workerEnv = {...process.env}
    // Nothing reaches a real collector or uses a real login.
    delete workerEnv.HEROKU_API_KEY
    delete workerEnv.IS_DEV_ENVIRONMENT
    delete workerEnv.DEBUG
    Object.assign(workerEnv, {
      HEROKU_ANALYTICS_URL: sink.url,
      HEROKU_CACHE_DIR: path.join(tmpDir, 'cache'),
      HEROKU_CONFIG_DIR: path.join(tmpDir, 'config'),
      HEROKU_DATA_DIR: dataDir,
      HOME: home,
      TEMP: tmpDir,
      TMP: tmpDir,
      TMPDIR: tmpDir,
      USERPROFILE: home,
    })
    // The worker gets its directories from the payload, not the environment.
    fields = {
      ...cliFields,
      cacheDir: workerEnv.HEROKU_CACHE_DIR!,
      configDir: workerEnv.HEROKU_CONFIG_DIR!,
      dataDir,
      skipAnalyticsEnv: undefined,
    }
  })

  afterEach(async function () {
    await sink.close()
    rmSync(tmpDir, {force: true, maxRetries: 3, recursive: true})
  })

  it('sends Herokulytics for the CLI, not for @oclif/core, from a payload in the environment', async function () {
    const {args, env} = handOffPayload(herokulyticsEnvelope('apps:info', fields), workerEnv, payloadDir(workerEnv.HEROKU_CACHE_DIR))

    expect(await runWorker(args, env)).to.equal(0)

    expect(sink.events).to.have.length(1)
    expect(sink.events[0].event).to.equal('apps:info')
    expect(sink.events[0].properties).to.include({
      cli: 'heroku', command: 'apps:info', install_id: INSTALL_ID, os: cliFields.platform, shell: cliFields.shell, version: CLI_VERSION,
    })
    expect(sink.events[0].properties).to.not.have.property('argv')
  })

  it('reads the user config from the data directory in the payload, not from the environment', async function () {
    const otherDataDir = path.join(tmpDir, 'other-data')
    mkdirSync(otherDataDir)
    writeFileSync(path.join(otherDataDir, 'config.json'), JSON.stringify({install: 'payload-install', schema: 1, skipAnalytics: false}))
    const envelope = herokulyticsEnvelope('apps:info', {...fields, dataDir: otherDataDir})
    const {args, env} = handOffPayload(envelope, workerEnv, payloadDir(workerEnv.HEROKU_CACHE_DIR))

    expect(await runWorker(args, env)).to.equal(0)

    expect(sink.events).to.have.length(1)
    expect(sink.events[0].properties).to.include({install_id: 'payload-install'})
  })

  it('sends from a payload in a file in the cache directory and deletes the file', async function () {
    const id = 'x'.repeat(MAX_ENV_PAYLOAD_LENGTH)
    const {args, env} = handOffPayload(herokulyticsEnvelope(id, fields), workerEnv, payloadDir(workerEnv.HEROKU_CACHE_DIR))
    expect(args, 'payload handed over in a file').to.have.length(1)

    expect(await runWorker(args, env)).to.equal(0)

    expect(existsSync(args[0]), 'payload file deleted').to.be.false
    expect(sink.events).to.have.length(1)
    expect(sink.events[0].event).to.equal(id)
  })

  it('deletes payload files that dead workers left, even when its own payload came in the environment', async function () {
    const dir = payloadDir(workerEnv.HEROKU_CACHE_DIR)
    mkdirSync(dir, {recursive: true})
    const stale = path.join(dir, 'heroku-telemetry-stale.json')
    const fresh = path.join(dir, 'heroku-telemetry-fresh.json')
    for (const file of [stale, fresh]) writeFileSync(file, '{}')
    const old = new Date(Date.now() - STALE_PAYLOAD_FILE_MS - 60_000)
    utimesSync(stale, old, old)
    const {args, env} = handOffPayload(herokulyticsEnvelope('apps:info', fields), workerEnv, dir)
    expect(args, 'payload handed over in the environment').to.deep.equal([])

    expect(await runWorker(args, env)).to.equal(0)

    expect(existsSync(stale), 'stale file deleted').to.be.false
    expect(existsSync(fresh), 'fresh file kept').to.be.true
    expect(sink.events).to.have.length(1)
  })

  for (const value of ['1', 'true', 'YES']) {
    it(`honors the HEROKU_SKIP_ANALYTICS=${value} opt-out the prerun hook read`, async function () {
      const envelope = herokulyticsEnvelope('apps:info', {...fields, skipAnalyticsEnv: value})
      const {args, env} = handOffPayload(envelope, workerEnv, payloadDir(workerEnv.HEROKU_CACHE_DIR))

      expect(await runWorker(args, env)).to.equal(0)

      expect(sink.events).to.deep.equal([])
    })
  }

  it('sends nothing for a payload from an older CLI, which has no config', async function () {
    const envelope = JSON.parse(herokulyticsEnvelope('apps:info', fields)) as WorkerEnvelope
    delete (envelope.payload as {config?: unknown}).config
    const {args, env} = handOffPayload(JSON.stringify(envelope), workerEnv, payloadDir(workerEnv.HEROKU_CACHE_DIR))

    expect(await runWorker(args, env)).to.equal(0)

    expect(sink.events).to.deep.equal([])
  })

  it('honors the skipAnalytics setting in the CLI config', async function () {
    writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({install: INSTALL_ID, schema: 1, skipAnalytics: true}))
    const {args, env} = handOffPayload(herokulyticsEnvelope('apps:info', fields), workerEnv, payloadDir(workerEnv.HEROKU_CACHE_DIR))

    expect(await runWorker(args, env)).to.equal(0)

    expect(sink.events).to.deep.equal([])
  })

  it('exits with an error when it has no payload', async function () {
    expect(await runWorker([], workerEnv)).to.equal(1)
    expect(sink.events).to.deep.equal([])
  })
})
