import {randomUUID} from 'node:crypto'
import {
  mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type {SerializedWorkerData} from './worker-payload.js'

/**
 * How the CLI hands a telemetry payload to its worker.
 *
 * The payload goes in an environment variable, or in a file when it is too
 * large for one. The file goes in the CLI's cache directory, which only the
 * user can read (the OS temp directory is shared by every user on Linux), or
 * in the temp directory when the cache directory isn't known. Either way it is handed over before spawn() returns, so
 * the CLI never waits on the worker. (Writing it to the worker's stdin made
 * the CLI wait on Windows until the worker had read the pipe, which it only
 * did after starting Node and loading its imports.)
 */

/** Environment variable that carries the payload to the worker. */
export const PAYLOAD_ENV = 'HEROKU_TELEMETRY_PAYLOAD'

/** Environment variable that tells the worker which directory payload files are in. */
export const PAYLOAD_DIR_ENV = 'HEROKU_TELEMETRY_PAYLOAD_DIR'

/** Directory, in the CLI's cache directory, for payload files. */
export const PAYLOAD_DIR_NAME = 'telemetry-payloads'

/**
 * Largest payload sent in the environment, in characters. Windows limits one
 * variable to 32,767 characters; anything larger goes in a file.
 */
export const MAX_ENV_PAYLOAD_LENGTH = 24 * 1024

const PAYLOAD_FILE_PREFIX = 'heroku-telemetry-'
const PAYLOAD_FILE_SUFFIX = '.json'

/** Payload files older than this were left by a worker that died. */
export const STALE_PAYLOAD_FILE_MS = 10 * 60 * 1000

// Envelope handed to the worker. The worker runs in a separate Node process,
// so module-level state in the command's process (e.g. the CLI version cached
// via setVersion) does not carry across. Fields the worker needs to re-hydrate
// before initializing clients belong here.
export interface WorkerEnvelope {
  cliVersion: string
  /** The CLI's data directory, where installed plugins are. */
  dataDir?: string
  payload: SerializedWorkerData
}

/**
 * Parse a worker envelope. Pure — no side effects.
 *
 * The caller is responsible for applying the envelope's cliVersion via
 * setVersion before any client (Sentry, OTEL) reads getVersion(). Keeping
 * the parse and the state hydration in the caller makes the ordering
 * visible at the call site.
 */
export function parseWorkerEnvelope(input: string): WorkerEnvelope {
  return JSON.parse(input) as WorkerEnvelope
}

export interface WorkerHandoff {
  /** Arguments to pass to the worker after its script path. */
  args: string[]
  /** The worker's environment. */
  env: NodeJS.ProcessEnv
}

function isPayloadFile(file: string, dir: string): boolean {
  const name = path.basename(file)
  return path.resolve(path.dirname(file)) === path.resolve(dir) && name.startsWith(PAYLOAD_FILE_PREFIX) && name.endsWith(PAYLOAD_FILE_SUFFIX)
}

/**
 * The directory for payload files: one in the CLI's cache directory, or the
 * OS temp directory when the cache directory isn't known.
 */
export function payloadDir(cacheDir: string | undefined): string {
  return cacheDir ? path.join(cacheDir, PAYLOAD_DIR_NAME) : os.tmpdir()
}

/**
 * Prepare the worker's arguments and environment for a serialized payload.
 * A payload too large for the environment is written to a new file in dir
 * that only the current user can read. The environment always names dir, so
 * every worker can sweep it.
 */
export function handOffPayload(serialized: string, env: NodeJS.ProcessEnv, dir: string): WorkerHandoff {
  const workerEnv = {...env}
  delete workerEnv[PAYLOAD_ENV]
  workerEnv[PAYLOAD_DIR_ENV] = dir
  if (serialized.length <= MAX_ENV_PAYLOAD_LENGTH) {
    return {args: [], env: {...workerEnv, [PAYLOAD_ENV]: serialized}}
  }

  mkdirSync(dir, {mode: 0o700, recursive: true})
  const file = path.join(dir, `${PAYLOAD_FILE_PREFIX}${randomUUID()}${PAYLOAD_FILE_SUFFIX}`)
  writeFileSync(file, serialized, {flag: 'wx', mode: 0o600})
  return {args: [file], env: workerEnv}
}

/**
 * Read the payload in the worker: from the environment, or from the payload
 * file named in its arguments, which it deletes. Ignores a file that isn't a
 * payload file in the directory named in PAYLOAD_DIR_ENV, so it never reads or
 * deletes anything else. Returns undefined when there is no payload.
 */
export function readWorkerInput(
  env: NodeJS.ProcessEnv = process.env,
  args: string[] = process.argv.slice(2),
): string | undefined {
  const fromEnv = env[PAYLOAD_ENV]
  if (fromEnv !== undefined) {
    delete env[PAYLOAD_ENV]
    return fromEnv
  }

  const [file] = args
  const dir = env[PAYLOAD_DIR_ENV]
  if (!file || !dir || !isPayloadFile(file, dir)) return undefined
  const payload = readFileSync(file, 'utf8')
  try {
    rmSync(file, {force: true})
  } catch {
    // Still send the payload; the sweep deletes the file later. (On Windows,
    // a scanner can hold a new file open briefly.)
  }

  return payload
}

/**
 * Delete payload files in dir left by workers that died before reading them.
 * Runs in the worker, after it has read its own payload, so the CLI never
 * pays for it.
 */
export function sweepStalePayloadFiles(dir: string, now: number = Date.now()): void {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }

  for (const name of names) {
    const file = path.join(dir, name)
    if (!isPayloadFile(file, dir)) continue
    try {
      if (now - statSync(file).mtimeMs > STALE_PAYLOAD_FILE_MS) rmSync(file, {force: true})
    } catch {
      // Another user's file, or already gone.
    }
  }
}
