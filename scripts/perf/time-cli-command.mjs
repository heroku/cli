#!/usr/bin/env node
// Times a CLI command and reports two things:
// - how much telemetry adds: the command with telemetry forced on (`on`)
//   against forced off (`off`);
// - with --base-entry, how fast the command is against another build of the
//   CLI, such as the PR's base: `off` against that build, also with telemetry
//   off (`base`).
//
// Run it from the root of a built CLI checkout:
//
//   npm run build && node scripts/perf/time-cli-command.mjs --runs 5 -- version
//   node scripts/perf/time-cli-command.mjs --base-entry ../main/bin/run.js --base-label main -- version
//
// Each run is wall-clock from spawn until the CLI process exits, which is what
// a user waits for. The cells run interleaved, in an order that rotates each
// iteration, so drift on a shared machine doesn't land on one cell. The first
// run of each cell is reported on its own, then warm-up runs are thrown away,
// then the timed runs are summarized. The first run includes one-time costs,
// such as Defender scanning files it hasn't seen, so compare medians.
//
// The runs of an iteration form a pair, so what telemetry adds (on − off)
// and how this build compares with the base (off − base) are medians of the
// paired differences. What telemetry adds also gets an interval (see
// timing-stats.mjs).
//
// After a run with telemetry on, the script waits for that run's telemetry
// workers to exit before the next run, so a lingering worker doesn't slow
// the next one. It reports how long the workers outlived the CLI.
//
// The CLI runs with a temporary home, data, cache and config directory, so it
// reads no Heroku token and loads none of the user's plugins.
//
// Telemetry is kept away from production: Herokulytics goes to a local sink
// started by this script, OTel goes to staging (IS_DEV_ENVIRONMENT=true)
// without a token, and Sentry only gets unexpected errors. An unknown command
// (exit 127) is an expected error, which goes to Honeycomb only. In CI,
// block-telemetry-hosts.sh also points the OTel and Sentry hosts at
// 127.0.0.1, so nothing reaches a live service.
// The sink must be a listening server, not a closed port: on Windows a
// connection to a refused localhost port retries for about 2 s.

/* eslint-disable no-await-in-loop -- runs are sequential on purpose, so they don't compete for CPU */
import {execFile, spawn, spawnSync} from 'node:child_process'
import {
  appendFileSync, closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import {createServer} from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {parseArgs, promisify} from 'node:util'

import {
  median, pairedDeltas, pairedSummary, percentile,
} from './timing-stats.mjs'

// The environment each cell runs with. `base` is the other build, with
// telemetry off. `on` sets ENABLE_WINDOWS_TELEMETRY so a build from before
// telemetry was on by default on Windows still sends it.
const CELLS = {
  base: {DISABLE_TELEMETRY: 'true'},
  off: {DISABLE_TELEMETRY: 'true'},
  on: {ENABLE_WINDOWS_TELEMETRY: 'true'},
}

// What the CLI must and must not log under DEBUG=heroku:analytics for each
// cell. Every hook that spawns a telemetry worker (prerun, postrun, finally,
// beforeExit) logs "spawning worker", so the on cell must spawn at least one.
const VERIFY_PATTERNS = {
  off: {expect: [/Telemetry disabled/], reject: [/Telemetry enabled/, /spawning worker/]},
  on: {expect: [/Telemetry enabled/, /spawning worker/], reject: [/Telemetry disabled/]},
}

// Lines a worker logs once it has read and parsed its input: the Herokulytics
// worker (spawned by prerun), the OTel worker (postrun or beforeExit) and the
// error worker (the finally hook, for a failed or unknown command).
// runWithDebug collects them with the CLI's own lines.
const WORKER_READ_INPUT = /Initializing Herokulytics client|Sending telemetry for command|Sending error to/g
const HEROKULYTICS_SPAWN = /prerun hook spawning worker/g

const execFileAsync = promisify(execFile)

function parseOptions(argv) {
  const {positionals, values} = parseArgs({
    allowPositionals: true,
    args: argv,
    options: {
      'base-entry': {type: 'string'},
      'base-label': {type: 'string'},
      entry: {type: 'string'},
      'expect-exit': {default: '0', type: 'string'},
      json: {type: 'string'},
      label: {type: 'string'},
      node: {type: 'string'},
      'pause-ms': {default: '250', type: 'string'},
      runs: {default: '10', type: 'string'},
      'verify-telemetry': {default: false, type: 'boolean'},
      warmup: {default: '4', type: 'string'},
      'warn-delta-ms': {type: 'string'},
      'warn-slower-pct': {type: 'string'},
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
  const baseEntry = values['base-entry']
  if (baseEntry && !existsSync(baseEntry)) throw new Error(`--base-entry not found: ${baseEntry}`)
  if (values['warn-slower-pct'] !== undefined && !baseEntry) throw new Error('--warn-slower-pct needs --base-entry')

  return {
    args: positionals.length > 0 ? positionals : ['version'],
    baseEntry: baseEntry ? path.resolve(baseEntry) : undefined,
    baseLabel: values['base-label'] ?? 'base',
    entry: path.resolve(entry),
    // The exit code a run must end with: 127 for an unknown command.
    expectExit: toCount('expect-exit', 0),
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
    warnSlowerPct: values['warn-slower-pct'] === undefined ? undefined : toCount('warn-slower-pct', 0),
  }
}

function startSink() {
  const hits = {base: 0, off: 0, on: 0}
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

// A temporary home and oclif directories, shared by every run so only the
// first run of each cell starts from empty. A temporary home means no
// ~/.netrc, so the CLI has no Heroku token to put on its OTel requests.
function makeSandbox() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'heroku-timing-'))
  return {
    env: {
      HEROKU_CACHE_DIR: path.join(root, 'cache'),
      HEROKU_CONFIG_DIR: path.join(root, 'config'),
      HEROKU_DATA_DIR: path.join(root, 'data'),
      HOME: root,
      USERPROFILE: root,
    },
    root,
  }
}

function cellEnv(cell, {port, sandbox}, extra = {}) {
  const env = {...process.env}
  for (const name of ['DEBUG', 'DISABLE_TELEMETRY', 'DO_NOT_TRACK', 'ENABLE_WINDOWS_TELEMETRY', 'HEROKU_API_KEY', 'HEROKU_SKIP_ANALYTICS', 'IS_HEROKU_TEST_ENV']) delete env[name]
  return {
    ...env,
    ...sandbox.env,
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
async function runOnce({args, entry, expectExit, node}, env) {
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
  if (code !== expectExit) {
    throw new Error(`${path.basename(entry)} ${args.join(' ')} exited with ${code ?? signal}, not ${expectExit}\n${stderr}`)
  }

  return {ms, stderr, stdout}
}

// How many telemetry workers are running on this machine.
async function liveWorkers() {
  if (process.platform === 'win32') {
    const {stdout} = await execFileAsync('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*telemetry-worker.js*' }).Count",
    ], {windowsHide: true})
    return Number(stdout.trim())
  }

  const {stdout} = await execFileAsync('ps', ['-A', '-o', 'args='])
  return stdout.split('\n').filter(line => line.includes('telemetry-worker.js')).length
}

// Waits until no telemetry worker is running, up to a bit more than a
// worker's 10 s lifetime. Returns how long it waited.
async function waitForWorkers(timeoutMs = 12_000) {
  const start = Date.now()
  while (await liveWorkers() > 0) {
    if (Date.now() - start > timeoutMs) {
      console.warn(`Telemetry workers still running after ${timeoutMs} ms; going on.`)
      break
    }

    await sleep(100)
  }

  return Date.now() - start
}

function formatMs(ms) {
  return Number.isNaN(ms) ? 'n/a' : `${Math.round(ms)} ms`
}

// How much slower this build is than the base build, with telemetry off: the
// median of the paired off − base differences, and that as a share of the
// base build's median run.
function baseDelta(results) {
  const ms = median(pairedDeltas(results.off.timed, results.base.timed))
  return {ms, pct: (ms / median(results.base.timed)) * 100}
}

function signed(text, n) {
  return `${n >= 0 ? '+' : ''}${text}`
}

function report(options, {cost, nodeVersion, output, results, sinkRequests, workersPerRun}) {
  const lines = [
    `### ${options.label}: \`${path.basename(options.entry)} ${options.args.join(' ')}\``,
    '',
    `${process.platform}-${process.arch}, Node ${nodeVersion} (\`${options.node}\`), ${options.runs} timed runs after 1 first + ${options.warmup} warm-up per cell.`,
    '',
    `CLI output: \`${output}\``,
    '',
    'The first run includes one-time costs, such as Defender scanning new files, so compare medians.',
    '',
    '| Build | Telemetry | First run | Median | p90 | Max | Herokulytics sink requests |',
    '|---|---|---|---|---|---|---|',
  ]
  for (const cell of Object.keys(results)) {
    const {cold, timed} = results[cell]
    const build = cell === 'base' ? options.baseLabel : 'this build'
    const telemetry = cell === 'on' ? 'on' : 'off'
    lines.push(`| ${build} | ${telemetry} | ${formatMs(cold)} | ${formatMs(median(timed))} | ${formatMs(percentile(timed, 90))} | ${formatMs(Math.max(...timed))} | ${sinkRequests[cell]} |`)
  }

  const {deltaSd, interval, medianDelta: delta} = cost
  lines.push(
    '',
    `**What telemetry adds (median of the paired on − off differences): ${signed(formatMs(delta), delta)}**`,
    '',
    `| Median paired difference | Nominal ${(interval.confidence * 100).toFixed(1)}% interval for it | SD of the differences |`,
    '|---|---|---|',
    `| ${signed(formatMs(delta), delta)} | ${formatMs(interval.lower)} to ${formatMs(interval.upper)} | ${formatMs(deltaSd)} |`,
    '',
  )
  if (options.warnDeltaMs !== undefined) {
    const over = delta > options.warnDeltaMs
    lines.push(`${over ? '⚠️ Over' : 'Within'} the ${formatMs(options.warnDeltaMs)} budget for what telemetry may add.`, '')
  }

  if (results.base) {
    const {ms, pct} = baseDelta(results)
    lines.push(`**Against ${options.baseLabel}, telemetry off (median of the paired off − base differences): ${signed(formatMs(ms), ms)} (${signed(`${pct.toFixed(1)}%`, pct)})**`, '')
    if (options.warnSlowerPct !== undefined) {
      const over = pct > options.warnSlowerPct
      lines.push(`${over ? '⚠️ Over' : 'Within'} the ${options.warnSlowerPct}% budget for how much slower than ${options.baseLabel} this build may be.`, '')
    }
  }

  const linger = results.on.lingerMs
  lines.push(`Telemetry workers outlived the CLI by a median of ${formatMs(median(linger))} (max ${formatMs(Math.max(...linger))}). `
    + 'Each run waited for them to exit before the next run.', '')
  if (workersPerRun !== undefined) {
    lines.push(`Telemetry workers per run with telemetry on (from DEBUG output): ${workersPerRun.spawned}, `
      + `of which ${workersPerRun.herokulytics} send Herokulytics. Only commands that run the prerun hook send Herokulytics; \`version\` doesn't.`, '')
  }

  return lines.join('\n')
}

// GitHub warning annotations for each budget the run went over.
function budgetWarnings(options, results, cost) {
  const warnings = []
  const {interval, medianDelta: delta} = cost
  if (options.warnDeltaMs !== undefined && delta > options.warnDeltaMs) {
    warnings.push(`::warning title=Telemetry cost over budget::${options.label}, ${options.args.join(' ')}: telemetry adds ${formatMs(delta)} `
      + `to a run (nominal ${(interval.confidence * 100).toFixed(1)}% interval ${formatMs(interval.lower)} to ${formatMs(interval.upper)}), over the ${formatMs(options.warnDeltaMs)} budget.`)
  }

  if (options.warnSlowerPct !== undefined) {
    const {ms, pct} = baseDelta(results)
    if (pct > options.warnSlowerPct) {
      warnings.push(`::warning title=Slower than ${options.baseLabel}::${options.label}, ${options.args.join(' ')}: a run takes ${formatMs(ms)} `
        + `(${pct.toFixed(1)}%) longer than on ${options.baseLabel} with telemetry off (median of the paired differences), over the ${options.warnSlowerPct}% budget.`)
    }
  }

  return warnings
}

// Runs the CLI once under DEBUG and returns everything it and its telemetry
// workers logged. Builds since the telemetry worker hand-off change log their
// workers to a file, telemetry-worker.log in the cache directory, and print
// its path; older builds pass their stderr on to the workers. Stderr is a
// file, not a pipe: on macOS and Linux a pipe is a socket, and the first
// worker to exit ends it for every process that shares it, so later workers'
// lines would be lost.
async function runWithDebug({args, entry, expectExit, node}, env, file) {
  const workerLog = path.join(env.HEROKU_CACHE_DIR, 'telemetry-worker.log')
  rmSync(workerLog, {force: true})
  const fd = openSync(file, 'w')
  try {
    const child = spawn(node, [entry, ...args], {env: {...env, DEBUG: 'heroku:analytics'}, stdio: ['ignore', 'ignore', fd], windowsHide: true})
    const {code, signal} = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (exitCode, exitSignal) => resolve({code: exitCode, signal: exitSignal}))
    })
    await waitForWorkers()
    const cliStderr = readFileSync(file, 'utf8')
    const logged = [...cliStderr.matchAll(/Telemetry worker output goes to (.+?)\r?$/gm)].map(match => match[1])
    const workerLogs = [...new Set(logged.length > 0 ? logged : [workerLog])]
    const stderr = cliStderr + workerLogs.map(log => (existsSync(log) ? readFileSync(log, 'utf8') : '')).join('')
    if (code !== expectExit) throw new Error(`${path.basename(entry)} ${args.join(' ')} exited with ${code ?? signal}, not ${expectExit}\n${stderr}`)
    return stderr
  } finally {
    closeSync(fd)
  }
}

function countMatches(text, pattern) {
  return (text.match(pattern) ?? []).length
}

// Runs each cell once under DEBUG and checks what telemetry logs: off spawns
// no worker, on spawns at least one, every worker reads its input, and every
// Herokulytics worker reaches the sink. Returns the worker counts for one run.
async function verifyTelemetry(options, context) {
  let workersPerRun
  for (const cell of ['on', 'off']) {
    const sinkBefore = context.hits[cell]
    const stderr = await runWithDebug(options, cellEnv(cell, context), path.join(context.sandbox.root, `debug-${cell}.log`))
    const fail = message => {
      throw new Error(`Telemetry ${cell} cell: ${message}. DEBUG output:\n${stderr}`)
    }

    for (const pattern of VERIFY_PATTERNS[cell].expect) if (!pattern.test(stderr)) fail(`expected a line matching ${pattern}`)
    for (const pattern of VERIFY_PATTERNS[cell].reject) if (pattern.test(stderr)) fail(`expected no line matching ${pattern}`)

    if (cell === 'on') {
      const spawned = countMatches(stderr, /spawning worker/g)
      const readInput = countMatches(stderr, WORKER_READ_INPUT)
      const herokulytics = countMatches(stderr, HEROKULYTICS_SPAWN)
      const sent = context.hits.on - sinkBefore
      if (readInput !== spawned) fail(`${spawned} workers spawned, but ${readInput} logged that they read their input`)
      if (sent < herokulytics) fail(`${herokulytics} Herokulytics workers spawned, but the sink got ${sent} requests`)
      workersPerRun = {herokulytics, spawned}
      console.log(`verified: telemetry on: ${spawned} workers spawned and read their input; the sink got ${sent} Herokulytics requests`)
    } else {
      console.log('verified: telemetry off: no worker spawned')
    }
  }

  return workersPerRun
}

async function main() {
  const options = parseOptions(process.argv.slice(2))
  if (process.env.IS_HEROKU_TEST_ENV) console.warn('IS_HEROKU_TEST_ENV is set; removing it for the CLI runs, because it turns telemetry off.')

  const {hits, port, server} = await startSink()
  const sandbox = makeSandbox()
  const context = {hits, port, sandbox}
  try {
    const cells = options.baseEntry ? ['base', 'off', 'on'] : ['off', 'on']
    const results = Object.fromEntries(cells.map(cell => [cell, {cold: 0, timed: []}]))
    results.on.lingerMs = []
    let output = ''
    const iterations = 1 + options.warmup + options.runs
    for (let i = 0; i < iterations; i++) {
      // Rotate the order each iteration, so no cell always follows another.
      const order = cells.map((_, j) => cells[(i + j) % cells.length])
      for (const cell of order) {
        const entry = cell === 'base' ? options.baseEntry : options.entry
        const {ms, stdout} = await runOnce({...options, entry}, cellEnv(cell, context))
        if (i === 0) results[cell].cold = ms
        else if (i > options.warmup) results[cell].timed.push(ms)
        if (i === 0 && cell === 'off') output = stdout.trim().split('\n')[0] ?? ''
        if (cell === 'on') results.on.lingerMs.push(await waitForWorkers())
        if (options.pauseMs > 0) await sleep(options.pauseMs)
      }
    }

    // Every worker has exited (or timed out), so the sink has every request.
    const sinkRequests = {...hits}

    // After timing, so the extra runs don't warm the first runs.
    const workersPerRun = options.verifyTelemetry ? await verifyTelemetry(options, context) : undefined

    const nodeVersion = spawnSync(options.node, ['-p', 'process.version'], {encoding: 'utf8'}).stdout.trim()

    const cost = pairedSummary(results.on.timed, results.off.timed)
    const markdown = report(options, {
      cost, nodeVersion, output, results, sinkRequests, workersPerRun,
    })
    console.log(markdown)
    // Report only: GitHub warning annotations, never a failure.
    for (const warning of budgetWarnings(options, results, cost)) console.log(warning)

    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
    if (options.json) {
      writeFileSync(options.json, `${JSON.stringify({
        arch: process.arch,
        args: options.args,
        baseEntry: options.baseEntry,
        baseLabel: options.baseEntry ? options.baseLabel : undefined,
        entry: options.entry,
        expectExit: options.expectExit,
        label: options.label,
        node: options.node,
        nodeVersion,
        output,
        platform: process.platform,
        results,
        sinkRequests,
        telemetryCost: cost,
        workersPerRun,
      }, null, 2)}\n`)
    }
  } finally {
    server.closeAllConnections()
    server.close()
    rmSync(sandbox.root, {force: true, maxRetries: 3, recursive: true})
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
