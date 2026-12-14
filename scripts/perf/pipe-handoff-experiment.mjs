#!/usr/bin/env node
/* eslint-disable no-await-in-loop -- runs are sequential on purpose, so they don't compete for CPU */
// Tests whether a parent that hands a payload to a detached child over a stdin
// pipe has to wait for the child to read it before the parent can exit, and
// which other hand-off designs avoid the wait. W-25261249.
//
// The child waits --delay-ms before reading its payload, standing in for the
// telemetry worker's Node startup and imports. If the parent's exit time grows
// with that delay, the parent is waiting on the child.
//
// Variants:
//   pipe-end          what worker-launcher.ts does today: write, end(), unref()
//   pipe-end-unref    the same, plus child.stdin.unref()
//   pipe-no-end       write, child.stdin.unref(), unref(); no end()
//   pipe-destroy      write, destroy the pipe in the write callback, unref()
//   env               payload in an environment variable, stdio ignored
//   file              payload in a temp file whose path is passed in argv, stdio ignored
//   none              no payload, stdio ignored (the cost of the spawn alone)
//
// Usage: node scripts/perf/pipe-handoff-experiment.mjs [--runs 5] [--delays 0,2000]
//          [--payload-bytes 8192] [--json out.json]

import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {
  appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'

const SCRIPT = fileURLToPath(import.meta.url)
const VARIANTS = ['pipe-end', 'pipe-end-unref', 'pipe-no-end', 'pipe-destroy', 'env', 'file', 'none']
const PAYLOAD_ENV = 'PIPE_EXPERIMENT_PAYLOAD'
// How long the child waits for stdin to end before giving up.
const CHILD_READ_TIMEOUT_MS = 10_000

function makePayload(bytes) {
  return 'x'.repeat(bytes)
}

// ---- child: wait, then read the payload and record what arrived ----

async function readStdin() {
  return new Promise(resolve => {
    let data = ''
    const timer = setTimeout(() => resolve({bytes: data.length, endReason: 'timeout'}), CHILD_READ_TIMEOUT_MS)
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', chunk => {
      data += chunk
    })
    process.stdin.on('end', () => {
      clearTimeout(timer)
      resolve({bytes: data.length, endReason: 'end'})
    })
    process.stdin.on('error', error => {
      clearTimeout(timer)
      resolve({bytes: data.length, endReason: `error: ${error.code ?? error.message}`})
    })
  })
}

async function child(variant, out, delayMs, payloadFile) {
  await sleep(delayMs)
  let result
  switch (variant) {
    case 'env': {
      result = {bytes: (process.env[PAYLOAD_ENV] ?? '').length, endReason: 'env'}
      break
    }

    case 'file': {
      const data = readFileSync(payloadFile, 'utf8')
      unlinkSync(payloadFile)
      result = {bytes: data.length, endReason: 'file'}
      break
    }

    case 'none': {
      result = {bytes: 0, endReason: 'none'}
      break
    }

    default: {
      result = await readStdin()
    }
  }

  writeFileSync(out, JSON.stringify(result))
  // A stdin that timed out is still open and would keep the child alive.
  process.stdin.destroy()
}

// ---- parent: hand the payload to a detached child, then exit naturally ----

function parent(variant, out, delayMs, payloadBytes) {
  const payload = makePayload(payloadBytes)
  const args = [SCRIPT, '--role', 'child', '--variant', variant, '--out', out, '--delay-ms', String(delayMs)]
  const usesPipe = variant.startsWith('pipe-')
  const env = {...process.env}
  if (variant === 'env') env[PAYLOAD_ENV] = payload
  if (variant === 'file') {
    const file = path.join(os.tmpdir(), `pipe-experiment-${randomBytes(8).toString('hex')}.json`)
    writeFileSync(file, payload, {mode: 0o600})
    args.push('--payload-file', file)
  }

  // Same options as worker-launcher.ts, apart from stdin for the non-pipe variants.
  const child = spawn(process.execPath, args, {
    detached: true,
    env,
    stdio: [usesPipe ? 'pipe' : 'ignore', 'ignore', 'ignore'],
    windowsHide: true,
  })
  child.on('error', () => {})

  if (usesPipe) {
    child.stdin.on('error', () => {})
    switch (variant) {
      case 'pipe-destroy': {
        child.stdin.write(payload, () => child.stdin.destroy())
        break
      }

      case 'pipe-end': {
        child.stdin.write(payload)
        child.stdin.end()
        break
      }

      case 'pipe-end-unref': {
        child.stdin.write(payload)
        child.stdin.end()
        child.stdin.unref()
        break
      }

      case 'pipe-no-end': {
        child.stdin.write(payload)
        child.stdin.unref()
        break
      }
    }
  }

  child.unref()
}

// ---- orchestrator: time each parent from spawn to exit ----

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

async function timeParent(variant, out, delayMs, payloadBytes) {
  const args = [SCRIPT,
    '--role',
    'parent',
    '--variant',
    variant,
    '--out',
    out,
    '--delay-ms',
    String(delayMs),
    '--payload-bytes',
    String(payloadBytes)]
  const start = process.hrtime.bigint()
  const proc = spawn(process.execPath, args, {stdio: 'ignore'})
  const code = await new Promise((resolve, reject) => {
    proc.on('error', reject)
    proc.on('exit', resolve)
  })
  const ms = Number(process.hrtime.bigint() - start) / 1e6
  if (code !== 0) throw new Error(`parent ${variant} exited with ${code}`)
  return ms
}

// Waits for the child's result so runs never overlap.
async function waitForResult(out, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(out)) {
      try {
        return JSON.parse(readFileSync(out, 'utf8'))
      } catch {
        // Partially written; try again.
      }
    }

    await sleep(50)
  }

  return null
}

function report({delays, nodeVersion, payloadBytes, results, runs}) {
  const lines = [
    `### Pipe hand-off experiment (${process.platform}-${process.arch}, Node ${nodeVersion})`,
    '',
    `${runs} runs per cell, ${payloadBytes}-byte payload. "Parent exit" is spawn to exit of the parent; the child waits the delay before reading its payload.`,
    '',
    '| Variant | Child delay | Parent exit (median) | Min | Max | Payload delivered |',
    '|---|---|---|---|---|---|',
  ]
  for (const delayMs of delays) {
    for (const variant of VARIANTS) {
      const cell = results[delayMs][variant]
      const delivered = cell.children.filter(c => c && c.bytes === payloadBytes).length
      const expected = variant === 'none' ? 'n/a' : `${delivered}/${cell.children.length}`
      const reasons = [...new Set(cell.children.map(c => c?.endReason ?? 'no result'))].join(', ')
      const [med, min, max] = [median(cell.parentMs), Math.min(...cell.parentMs), Math.max(...cell.parentMs)].map(n => Math.round(n))
      lines.push(`| ${variant} | ${delayMs} ms | ${med} ms | ${min} ms | ${max} ms | ${expected} (${reasons}) |`)
    }
  }

  lines.push('', 'If `pipe-end` grows with the child delay and the others stay near `none`, the parent waits for the child to read its stdin before it can exit.', '')
  return lines.join('\n')
}

async function orchestrate({delays, json, payloadBytes, runs}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pipe-experiment-'))
  const results = {}
  try {
    for (const delayMs of delays) {
      results[delayMs] = Object.fromEntries(VARIANTS.map(v => [v, {children: [], parentMs: []}]))
      // One warmup per variant, not recorded.
      for (const variant of VARIANTS) {
        const out = path.join(dir, `warmup-${delayMs}-${variant}.json`)
        await timeParent(variant, out, delayMs, payloadBytes)
        await waitForResult(out, delayMs + CHILD_READ_TIMEOUT_MS + 2000)
      }

      for (let i = 0; i < runs; i++) {
        // Rotate the order so no variant always runs first.
        const order = [...VARIANTS.slice(i % VARIANTS.length), ...VARIANTS.slice(0, i % VARIANTS.length)]
        for (const variant of order) {
          const out = path.join(dir, `${delayMs}-${variant}-${i}.json`)
          const ms = await timeParent(variant, out, delayMs, payloadBytes)
          const childResult = await waitForResult(out, delayMs + CHILD_READ_TIMEOUT_MS + 2000)
          results[delayMs][variant].parentMs.push(ms)
          results[delayMs][variant].children.push(childResult)
          console.log(`delay ${delayMs} ms  ${variant.padEnd(15)} parent ${Math.round(ms)} ms  child ${JSON.stringify(childResult)}`)
        }
      }
    }
  } finally {
    rmSync(dir, {force: true, recursive: true})
  }

  const summary = {
    delays, nodeVersion: process.version, payloadBytes, results, runs,
  }
  const text = report(summary)
  console.log(`\n${text}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
  if (json) writeFileSync(json, JSON.stringify({arch: process.arch, platform: process.platform, ...summary}, null, 2))
}

const {values} = parseArgs({
  options: {
    'delay-ms': {default: '0', type: 'string'},
    delays: {default: '0,2000', type: 'string'},
    json: {type: 'string'},
    out: {type: 'string'},
    'payload-bytes': {default: '8192', type: 'string'},
    'payload-file': {type: 'string'},
    role: {default: 'orchestrator', type: 'string'},
    runs: {default: '5', type: 'string'},
    variant: {type: 'string'},
  },
})

switch (values.role) {
  case 'child': {
    await child(values.variant, values.out, Number(values['delay-ms']), values['payload-file'])
    break
  }

  case 'parent': {
    parent(values.variant, values.out, Number(values['delay-ms']), Number(values['payload-bytes']))
    break
  }

  default: {
    await orchestrate({
      delays: values.delays.split(',').map(Number),
      json: values.json,
      payloadBytes: Number(values['payload-bytes']),
      runs: Number(values.runs),
    })
  }
}
