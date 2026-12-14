import {randomUUID} from 'node:crypto'
import {
  readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * How the CLI hands a telemetry payload to its worker.
 *
 * The payload goes in an environment variable, or in a temp file when it is
 * too large for one. Either way it is handed over before spawn() returns, so
 * the CLI never waits on the worker. (Writing it to the worker's stdin made
 * the CLI wait on Windows until the worker had read the pipe, which it only
 * did after starting Node and loading its imports.)
 */

/** Environment variable that carries the payload to the worker. */
export const PAYLOAD_ENV = 'HEROKU_TELEMETRY_PAYLOAD'

/**
 * Largest payload sent in the environment, in characters. Windows limits one
 * variable to 32,767 characters; anything larger goes in a temp file.
 */
export const MAX_ENV_PAYLOAD_LENGTH = 24 * 1024

const PAYLOAD_FILE_PREFIX = 'heroku-telemetry-'
const PAYLOAD_FILE_SUFFIX = '.json'

/** Payload files older than this were left by a worker that died. */
export const STALE_PAYLOAD_FILE_MS = 10 * 60 * 1000

export interface WorkerHandoff {
  /** Arguments to pass to the worker after its script path. */
  args: string[]
  /** The worker's environment. */
  env: NodeJS.ProcessEnv
}

function isPayloadFile(file: string, tmpDir: string): boolean {
  const name = path.basename(file)
  return path.resolve(path.dirname(file)) === path.resolve(tmpDir) && name.startsWith(PAYLOAD_FILE_PREFIX) && name.endsWith(PAYLOAD_FILE_SUFFIX)
}

/**
 * Prepare the worker's arguments and environment for a serialized payload.
 * A payload too large for the environment is written to a new temp file that
 * only the current user can read.
 */
export function handOffPayload(serialized: string, env: NodeJS.ProcessEnv = process.env, tmpDir: string = os.tmpdir()): WorkerHandoff {
  const workerEnv = {...env}
  delete workerEnv[PAYLOAD_ENV]
  if (serialized.length <= MAX_ENV_PAYLOAD_LENGTH) {
    return {args: [], env: {...workerEnv, [PAYLOAD_ENV]: serialized}}
  }

  const file = path.join(tmpDir, `${PAYLOAD_FILE_PREFIX}${randomUUID()}${PAYLOAD_FILE_SUFFIX}`)
  writeFileSync(file, serialized, {flag: 'wx', mode: 0o600})
  return {args: [file], env: workerEnv}
}

/**
 * Read the payload in the worker: from the environment, or from the temp file
 * named in its arguments, which it deletes. Ignores a file that isn't a
 * payload file in the temp directory, so it never reads or deletes anything
 * else. Returns undefined when there is no payload.
 */
export function readWorkerInput(
  env: NodeJS.ProcessEnv = process.env,
  args: string[] = process.argv.slice(2),
  tmpDir: string = os.tmpdir(),
): string | undefined {
  const fromEnv = env[PAYLOAD_ENV]
  if (fromEnv !== undefined) {
    delete env[PAYLOAD_ENV]
    return fromEnv
  }

  const [file] = args
  if (!file || !isPayloadFile(file, tmpDir)) return undefined
  try {
    return readFileSync(file, 'utf8')
  } finally {
    rmSync(file, {force: true})
  }
}

/**
 * Delete payload files left by workers that died before reading them. Runs in
 * the worker, after it has read its own payload, so the CLI never pays for it.
 */
export function sweepStalePayloadFiles(tmpDir: string = os.tmpdir(), now: number = Date.now()): void {
  let names: string[]
  try {
    names = readdirSync(tmpDir)
  } catch {
    return
  }

  for (const name of names) {
    const file = path.join(tmpDir, name)
    if (!isPayloadFile(file, tmpDir)) continue
    try {
      if (now - statSync(file).mtimeMs > STALE_PAYLOAD_FILE_MS) rmSync(file, {force: true})
    } catch {
      // Another user's file, or already gone.
    }
  }
}
