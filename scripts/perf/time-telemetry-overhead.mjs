#!/usr/bin/env node
// Times a CLI command with telemetry forced on and forced off, and reports the
// difference. Run it from the root of a built CLI checkout:
//
//   npm run build && node scripts/perf/time-telemetry-overhead.mjs --runs 5 -- version
//
// Each run is wall-clock from spawn until the CLI process exits, which is what
// a user waits for. The two cells run interleaved (on/off, then off/on, ...) so
// drift on a shared machine doesn't land on one cell. The first run of each
// cell is reported on its own as the cold run, then warm-up runs are thrown
// away, then the timed runs are summarized.
//
// Telemetry is kept away from production: Herokulytics goes to a local sink
// started by this script, and OTel goes to staging (IS_DEV_ENVIRONMENT=true).
// In CI, block-telemetry-hosts.sh also points the OTel and Sentry hosts at
// 127.0.0.1, so nothing reaches a live service. A local run still sends OTel
// to staging.
// The sink must be a listening server, not a closed port: on Windows a
// connection to a refused localhost port retries for about 2 s.

/* eslint-disable no-await-in-loop -- runs are sequential on purpose, so they don't compete for CPU */
import {spawn, spawnSync} from 'node:child_process'
import {appendFileSync, existsSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import path from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'

const CELLS = {
  off: {DISABLE_TELEMETRY: 'true'},
  on: {ENABLE_WINDOWS_TELEMETRY: 'true'},
}

// What bin/run.js logs under DEBUG=heroku:analytics for each cell. Every hook
// that spawns a telemetry worker (prerun, postrun, beforeExit) logs
// "spawning worker", so the on cell must spawn at least one.
const VERIFY_PATTERNS = {
  off: [/Telemetry disabled/],
  on: [/Telemetry enabled/, /spawning worker/],
}

export function median(values) {
  return percentile(values, 50)
}

// Nearest-rank percentile.
export function percentile(values, p) {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[rank - 1]
}

function parseOptions(argv) {
  const {positionals, values} = parseArgs({
    allowPositionals: true,
    args: argv,
    options: {
      entry: {type: 'string'},
      json: {type: 'string'},
      label: {type: 'string'},
      node: {type: 'string'},
      'pause-ms': {default: '1000', type: 'string'},
      runs: {default: '10', type: 'string'},
      'verify-telemetry': {default: false, type: 'boolean'},
      warmup: {default: '2', type: 'string'},
      'warn-delta-ms': {type: 'string'},
    },
  })

  const toCount = (name, min) => {
    const n = Number(values[name])
    if (!Number.isInteger(n) || n < min) throw new Error(`--${name} must be an integer >= ${min}, got ${values[name]}`)
    return n
  }

  // bin/run.js on current main; bin/run (no extension) before #3610.
  const entry = values.entry ?? ['bin/run.js', 'bin/run'].find(candidate => existsSync(candidate))
  if (!entry || !existsSync(entry)) throw new Error('No CLI entry point found. Run from a CLI checkout or pass --entry.')

  return {
    args: positionals.length > 0 ? positionals : ['version'],
    entry: path.resolve(entry),
    json: values.json,
    label: values.label ?? path.basename(process.cwd()),
    // A packaged CLI runs on its bundled Node (bin/node or bin/node.exe), and
    // its telemetry worker inherits that Node through process.execPath.
    node: values.node ? path.resolve(values.node) : process.execPath,
    pauseMs: toCount('pause-ms', 0),
    runs: toCount('runs', 1),
    verifyTelemetry: values['verify-telemetry'],
    warmup: toCount('warmup', 0),
    warnDeltaMs: values['warn-delta-ms'] === undefined ? undefined : toCount('warn-delta-ms', 0),
  }
}

function startSink() {
  const hits = {off: 0, on: 0}
  const server = createServer((req, res) => {
    const cell = req.url.split(/[/?]/)[1]
    if (cell in hits) hits[cell]++
    req.resume()
    res.writeHead(204).end()
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({hits, port: server.address().port, server}))
  })
}

function cellEnv(cell, port, extra = {}) {
  const env = {...process.env}
  for (const name of ['DEBUG', 'DISABLE_TELEMETRY', 'ENABLE_WINDOWS_TELEMETRY', 'IS_HEROKU_TEST_ENV']) delete env[name]
  return {
    ...env,
    ...CELLS[cell],
    // The path tells the sink which cell a request came from, even when a
    // detached worker sends after its parent has exited.
    HEROKU_ANALYTICS_URL: `http://127.0.0.1:${port}/${cell}`,
    // Keeps the auto-update (plugin-update) and the update-available check
    // (plugin-warn-if-update-available) out of the timings. On a packaged CLI
    // the first run would otherwise start `heroku update --autoupdate`.
    HEROKU_DISABLE_AUTOUPDATE: 'true',
    HEROKU_SKIP_NEW_VERSION_CHECK: 'true',
    IS_DEV_ENVIRONMENT: 'true',
    ...extra,
  }
}

// Must stay async: a sync spawn would block this process's event loop, and
// with it the sink, while the CLI waits on a telemetry send.
async function runOnce({args, entry, node}, env) {
  const start = process.hrtime.bigint()
  const child = spawn(node, [entry, ...args], {env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true})
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => {
    stdout += chunk
  })
  child.stderr.on('data', chunk => {
    stderr += chunk
  })
  const closed = new Promise(resolve => {
    child.once('close', resolve)
  })
  const {code, signal} = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (exitCode, exitSignal) => resolve({code: exitCode, signal: exitSignal}))
  })
  const ms = Number(process.hrtime.bigint() - start) / 1e6
  await closed
  if (code !== 0) {
    throw new Error(`${path.basename(entry)} ${args.join(' ')} exited with ${code ?? signal}\n${stderr}`)
  }

  return {ms, stderr, stdout}
}

function formatMs(ms) {
  return `${Math.round(ms)} ms`
}

function onOffDelta(results) {
  return median(results.on.timed) - median(results.off.timed)
}

function report(options, {nodeVersion, output, results, sinkRequests, workersPerRun}) {
  const lines = [
    `### ${options.label}: \`${path.basename(options.entry)} ${options.args.join(' ')}\``,
    '',
    `${process.platform}-${process.arch}, Node ${nodeVersion} (\`${options.node}\`), ${options.runs} timed runs after 1 cold + ${options.warmup} warm-up per cell.`,
    '',
    `CLI output: \`${output}\``,
    '',
    '| Telemetry | Cold | Median | p90 | Max | Herokulytics sink requests |',
    '|---|---|---|---|---|---|',
  ]
  for (const cell of ['on', 'off']) {
    const {cold, timed} = results[cell]
    lines.push(`| ${cell} | ${formatMs(cold)} | ${formatMs(median(timed))} | ${formatMs(percentile(timed, 90))} | ${formatMs(Math.max(...timed))} | ${sinkRequests[cell]} |`)
  }

  const delta = onOffDelta(results)
  lines.push('', `**on − off median: ${delta >= 0 ? '+' : ''}${formatMs(delta)}**`, '')
  if (options.warnDeltaMs !== undefined) {
    const over = delta > options.warnDeltaMs
    lines.push(`${over ? '⚠️ Over' : 'Within'} the ${formatMs(options.warnDeltaMs)} budget for what telemetry may add.`, '')
  }

  if (workersPerRun !== undefined) lines.push(`Telemetry workers spawned per run with telemetry on (from DEBUG output): ${workersPerRun}`, '')
  return lines.join('\n')
}

// Returns how many telemetry workers one run spawns with telemetry on.
async function verifyTelemetry(options, port) {
  let workersPerRun = 0
  for (const cell of ['on', 'off']) {
    const {stderr} = await runOnce(options, cellEnv(cell, port, {DEBUG: 'heroku:analytics'}))
    for (const pattern of VERIFY_PATTERNS[cell]) {
      if (!pattern.test(stderr)) {
        throw new Error(`Telemetry ${cell} cell: expected DEBUG output to match ${pattern}, got:\n${stderr}`)
      }
    }

    if (cell === 'on') workersPerRun = stderr.match(/spawning worker/g).length
    console.log(`verified: telemetry ${cell} cell logs ${VERIFY_PATTERNS[cell].join(' and ')}`)
  }

  return workersPerRun
}

async function main() {
  const options = parseOptions(process.argv.slice(2))
  if (process.env.IS_HEROKU_TEST_ENV) console.warn('IS_HEROKU_TEST_ENV is set; removing it for the CLI runs, because it turns telemetry off.')

  const {hits, port, server} = await startSink()
  try {
    const results = {off: {cold: 0, timed: []}, on: {cold: 0, timed: []}}
    let output = ''
    const iterations = 1 + options.warmup + options.runs
    for (let i = 0; i < iterations; i++) {
      // Off first on the cold iteration, so the on cell's cold run shows only
      // the cost of the files telemetry adds; alternate after that.
      const order = i % 2 === 0 ? ['off', 'on'] : ['on', 'off']
      for (const cell of order) {
        const {ms, stdout} = await runOnce(options, cellEnv(cell, port))
        if (i === 0) {
          results[cell].cold = ms
          output ||= stdout.trim().split('\n')[0] ?? ''
        } else if (i > options.warmup) results[cell].timed.push(ms)
        if (options.pauseMs > 0) await sleep(options.pauseMs)
      }
    }

    // Give a detached worker from the last run time to send before counting.
    await sleep(Math.max(options.pauseMs, 1000))
    const sinkRequests = {...hits}

    // After timing, so the extra runs don't warm the cold runs.
    const workersPerRun = options.verifyTelemetry ? await verifyTelemetry(options, port) : undefined

    const nodeVersion = spawnSync(options.node, ['-p', 'process.version'], {encoding: 'utf8'}).stdout.trim()

    const markdown = report(options, {
      nodeVersion, output, results, sinkRequests, workersPerRun,
    })
    console.log(markdown)
    // Report only: a GitHub warning annotation, never a failure.
    const delta = onOffDelta(results)
    if (options.warnDeltaMs !== undefined && delta > options.warnDeltaMs) {
      console.log(`::warning title=Telemetry cost over budget::${options.label}: telemetry adds ${formatMs(delta)} to the median run, over the ${formatMs(options.warnDeltaMs)} budget.`)
    }

    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
    if (options.json) {
      writeFileSync(options.json, `${JSON.stringify({
        arch: process.arch,
        args: options.args,
        entry: options.entry,
        label: options.label,
        node: options.node,
        nodeVersion,
        output,
        platform: process.platform,
        results,
        sinkRequests,
        workersPerRun,
      }, null, 2)}\n`)
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
