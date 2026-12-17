import {expect} from 'chai'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const preload = pathToFileURL(path.join(root, 'test/helpers/module-load-log/register.mjs')).href

// The modules the built CLI resolves while it runs args.
function modulesLoadedBy(args: string[]): string[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-imports-'))
  const log = path.join(dir, 'modules.txt')
  try {
    const result = spawnSync(process.execPath, ['--import', preload, path.join(root, 'bin/run.js'), ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        DISABLE_TELEMETRY: 'true',
        HEROKU_SKIP_NEW_VERSION_CHECK: 'true',
        MODULE_LOAD_LOG: log,
      },
      timeout: 60_000,
    })
    expect(result.status, result.stderr).to.equal(0)
    return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)
  } finally {
    fs.rmSync(dir, {force: true, recursive: true})
  }
}

describe('startup imports', function () {
  // @heroku-cli/command takes a few hundred milliseconds to load, more than
  // the rest of `heroku version`. An import from an init hook, or from
  // anything one imports, brings it back.
  for (const args of [['version'], ['--help']]) {
    it(`heroku ${args.join(' ')} does not load @heroku-cli/command`, function () {
      const modules = modulesLoadedBy(args)

      expect(modules.some(url => url.includes('/node_modules/@oclif/core/')), 'the module log records loads').to.be.true
      const loaded = modules.filter(url => url.includes('/node_modules/@heroku-cli/command/'))
      expect(loaded.length, `loads ${loaded[0]}`).to.equal(0)
    })
  }
})
