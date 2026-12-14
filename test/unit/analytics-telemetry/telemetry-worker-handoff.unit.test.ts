import {expect} from 'chai'
import {spawn} from 'node:child_process'
import {
  existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'

import {Telemetry} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {MAX_ENV_PAYLOAD_LENGTH, parseWorkerEnvelope} from '../../../src/lib/analytics-telemetry/worker-handoff.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// The built launcher, so the CLI process below starts as fast as the real one.
const LAUNCHER = path.resolve(__dirname, '../../../dist/lib/analytics-telemetry/worker-launcher.js')

// The stub worker waits this long before it reads its payload, like a real
// worker starting Node and loading its imports, only slower.
const WORKER_DELAY_MS = 3000
// How soon the CLI must exit, and close its output, after it starts the worker.
const MAX_EXIT_MS = 1000

const STUB_WORKER = `
import {readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'

setTimeout(() => {
  const file = process.argv[2]
  const payload = process.env.HEROKU_TELEMETRY_PAYLOAD ?? readFileSync(file, 'utf8')
  if (file) rmSync(file, {force: true})
  writeFileSync(process.env.STUB_OUTPUT + '.tmp', payload)
  renameSync(process.env.STUB_OUTPUT + '.tmp', process.env.STUB_OUTPUT)
}, ${WORKER_DELAY_MS})
`

const CLI = `
import {spawnTelemetryWorker} from ${JSON.stringify(pathToFileURL(LAUNCHER).href)}

spawnTelemetryWorker(JSON.parse(process.env.STUB_DATA), {workerPath: process.env.STUB_WORKER})
process.stdout.write('spawned\\n')
`

const telemetry: Telemetry = {
  _type: 'otel',
  cliRunDuration: 100,
  command: 'apps:info',
  commandRunDuration: 50,
  exitCode: 0,
  exitState: 'successful',
  isTTY: true,
  isVersionOrHelp: false,
  lifecycleHookCompletion: {
    command_not_found: false, init: true, postrun: true, prerun: true,
  },
  os: process.platform,
  version: '1.0.0',
}

/**
 * Run the CLI stand-in; resolve with how long after starting the worker it
 * exited and its stdout and stderr closed. Timing to 'close', not 'exit',
 * catches a worker that holds the CLI's output open, which would make
 * `$x = heroku version` or `heroku apps | jq` wait for the worker.
 */
function runCli(env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [env.STUB_CLI!], {env, stdio: ['ignore', 'pipe', 'pipe']})
    let spawnedAt: number | undefined
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (spawnedAt === undefined && chunk.includes('spawned')) spawnedAt = performance.now()
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', code => {
      if (code !== 0 || spawnedAt === undefined) {
        reject(new Error(`The CLI stand-in exited ${code} before starting the worker: ${stderr}`))
      } else {
        resolve(performance.now() - spawnedAt)
      }
    })
  })
}

async function waitForFile(file: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs
  while (!existsSync(file)) {
    if (Date.now() > deadline) throw new Error(`The worker never wrote ${file}`)
    // eslint-disable-next-line no-await-in-loop
    await sleep(100)
  }

  return readFileSync(file, 'utf8')
}

describe('telemetry worker hand-off', function () {
  this.timeout(30_000)
  let tmpDir: string

  before(function () {
    if (!existsSync(LAUNCHER)) throw new Error(`${LAUNCHER} is missing; run npm run build`)
  })

  beforeEach(function () {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'telemetry-handoff-test-'))
    writeFileSync(path.join(tmpDir, 'worker.mjs'), STUB_WORKER)
    writeFileSync(path.join(tmpDir, 'cli.mjs'), CLI)
  })

  afterEach(function () {
    rmSync(tmpDir, {force: true, maxRetries: 3, recursive: true})
  })

  const cases = [
    {data: telemetry, name: 'in the environment'},
    {data: {...telemetry, command: 'x'.repeat(MAX_ENV_PAYLOAD_LENGTH)}, name: 'in a temp file'},
  ]
  for (const {data, name} of cases) {
    it(`does not wait for a slow worker to read a payload handed over ${name}`, async function () {
      const output = path.join(tmpDir, 'received.json')
      const env = {
        ...process.env,
        DEBUG: '',
        STUB_CLI: path.join(tmpDir, 'cli.mjs'),
        STUB_DATA: JSON.stringify(data),
        STUB_OUTPUT: output,
        STUB_WORKER: path.join(tmpDir, 'worker.mjs'),
      }

      const exitMs = await runCli(env)
      expect(exitMs, 'ms from starting the worker to the CLI exiting').to.be.below(MAX_EXIT_MS)

      const received = await waitForFile(output, WORKER_DELAY_MS + 10_000)
      expect(parseWorkerEnvelope(received).payload).to.deep.equal(data)
    })
  }
})
