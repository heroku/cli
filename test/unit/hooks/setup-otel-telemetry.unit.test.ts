import {Config} from '@oclif/core'
import {expect} from 'chai'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import hook from '../../../src/hooks/init/setup-otel-telemetry.js'
import {isTelemetryEnabled, loadConfigFileOptOut} from '../../../src/lib/analytics-telemetry/telemetry-config.js'

describe('init hook: setup-otel-telemetry', function () {
  let dir: string
  let originalTestEnv: string | undefined
  let originalPlatform: string

  beforeEach(function () {
    dir = mkdtempSync(path.join(os.tmpdir(), 'init-hook-opt-out-'))
    originalTestEnv = process.env.IS_HEROKU_TEST_ENV
    delete process.env.IS_HEROKU_TEST_ENV
    originalPlatform = process.platform
    Object.defineProperty(process, 'platform', {value: 'darwin'})
    delete (globalThis as {cliTelemetry?: unknown}).cliTelemetry
  })

  afterEach(function () {
    process.env.IS_HEROKU_TEST_ENV = originalTestEnv
    delete process.env.DO_NOT_TRACK
    Object.defineProperty(process, 'platform', {value: originalPlatform})
    delete (globalThis as {cliTelemetry?: unknown}).cliTelemetry
    rmSync(dir, {force: true, recursive: true})
    // With the file gone, this clears the opt-out for later tests.
    loadConfigFileOptOut(dir, dir)
  })

  function runHook() {
    const config = {cacheDir: dir, configDir: dir, dataDir: dir} as unknown as Config
    return hook.call({config} as never, {
      argv: [], config, context: {} as never, id: 'apps',
    })
  }

  it('turns off all telemetry when config.json sets skipAnalytics', async function () {
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify({schema: 1, skipAnalytics: true}))
    await runHook()
    expect(isTelemetryEnabled()).to.be.false
    expect((globalThis as {cliTelemetry?: unknown}).cliTelemetry).to.be.undefined
  })

  it('does not read config.json when an environment opt-out is already on', async function () {
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify({schema: 1, skipAnalytics: true}))
    process.env.DO_NOT_TRACK = '1'
    await runHook()
    delete process.env.DO_NOT_TRACK
    // The file was never read, so only the cleared variable kept telemetry off.
    expect(isTelemetryEnabled()).to.be.true
  })
})
