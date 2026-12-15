import {expect} from 'chai'
import fs, {
  existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import * as sinon from 'sinon'

import {
  handOffPayload, MAX_ENV_PAYLOAD_LENGTH, PAYLOAD_DIR_ENV, PAYLOAD_DIR_NAME, PAYLOAD_ENV, payloadDir, readWorkerInput,
  STALE_PAYLOAD_FILE_MS, sweepStalePayloadFiles,
} from '../../../src/lib/analytics-telemetry/worker-handoff.js'

describe('worker hand-off', function () {
  let tmpDir: string

  beforeEach(function () {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'worker-handoff-test-'))
  })

  afterEach(function () {
    rmSync(tmpDir, {force: true, recursive: true})
  })

  describe('payloadDir', function () {
    it('is a directory in the CLI cache directory', function () {
      expect(payloadDir(path.join(tmpDir, 'cache'))).to.equal(path.join(tmpDir, 'cache', PAYLOAD_DIR_NAME))
    })

    it('is the temp directory when the cache directory is not known', function () {
      expect(payloadDir(undefined)).to.equal(os.tmpdir())
    })
  })

  describe('handOffPayload', function () {
    it('puts a small payload in the environment, keeping the rest of it', function () {
      const handoff = handOffPayload('{"small":true}', {PATH: '/bin'}, tmpDir)

      expect(handoff.args).to.deep.equal([])
      expect(handoff.env).to.deep.equal({PATH: '/bin', [PAYLOAD_DIR_ENV]: tmpDir, [PAYLOAD_ENV]: '{"small":true}'})
    })

    it('puts a payload too large for the environment in a file only the user can read, and names its directory', function () {
      const serialized = 'x'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1)
      const dir = path.join(tmpDir, 'cache', PAYLOAD_DIR_NAME)
      const {args, env} = handOffPayload(serialized, {PATH: '/bin'}, dir)

      expect(args).to.have.length(1)
      expect(path.dirname(args[0])).to.equal(dir)
      expect(readFileSync(args[0], 'utf8')).to.equal(serialized)
      expect(env).to.deep.equal({PATH: '/bin', [PAYLOAD_DIR_ENV]: dir})
      if (process.platform !== 'win32') {
        expect(statSync(dir).mode.toString(8).slice(-3), 'directory').to.equal('700')
        expect(statSync(args[0]).mode.toString(8).slice(-3), 'file').to.equal('600')
      }
    })

    it('does not pass on a payload or payload directory the CLI itself was given', function () {
      const given = {[PAYLOAD_DIR_ENV]: '/elsewhere', [PAYLOAD_ENV]: 'stale'}

      expect(handOffPayload('x'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1), given, tmpDir).env).to.deep.equal({[PAYLOAD_DIR_ENV]: tmpDir})
      expect(handOffPayload('{}', given, tmpDir).env).to.deep.equal({[PAYLOAD_DIR_ENV]: tmpDir, [PAYLOAD_ENV]: '{}'})
    })

    it('does not modify the environment it was given', function () {
      const env = {PATH: '/bin'}
      handOffPayload('{}', env, tmpDir)

      expect(env).to.deep.equal({PATH: '/bin'})
    })
  })

  describe('readWorkerInput', function () {
    it('reads the payload from the environment and removes it', function () {
      const env: NodeJS.ProcessEnv = {[PAYLOAD_ENV]: '{"from":"env"}'}

      expect(readWorkerInput(env, [])).to.equal('{"from":"env"}')
      expect(env).to.not.have.property(PAYLOAD_ENV)
    })

    it('reads the payload from its file and deletes the file', function () {
      const serialized = 'y'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1)
      const {args, env} = handOffPayload(serialized, {}, tmpDir)

      expect(readWorkerInput(env, args)).to.equal(serialized)
      expect(existsSync(args[0])).to.be.false
    })

    it('still returns the payload when the file cannot be deleted', function () {
      const serialized = 'z'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1)
      const {args, env} = handOffPayload(serialized, {}, tmpDir)
      const rmSync = sinon.stub(fs, 'rmSync').throws(Object.assign(new Error('EBUSY'), {code: 'EBUSY'}))
      syncBuiltinESMExports()

      try {
        expect(readWorkerInput(env, args)).to.equal(serialized)
        expect(rmSync.calledOnce).to.be.true
      } finally {
        rmSync.restore()
        syncBuiltinESMExports()
      }
    })

    it('neither reads nor deletes a file that is not a payload file in the payload directory', function () {
      const other = path.join(tmpDir, 'other.json')
      writeFileSync(other, '{}')
      const unnamed = path.join(tmpDir, 'heroku-telemetry-abc.json')
      writeFileSync(unnamed, '{}')
      const elsewhere = mkdtempSync(path.join(os.tmpdir(), 'worker-handoff-elsewhere-'))
      const outside = path.join(elsewhere, 'heroku-telemetry-abc.json')
      writeFileSync(outside, '{}')
      const env = {[PAYLOAD_DIR_ENV]: tmpDir}

      try {
        expect(readWorkerInput(env, [other]), 'not a payload file').to.be.undefined
        expect(readWorkerInput(env, [outside]), 'outside the payload directory').to.be.undefined
        expect(readWorkerInput({}, [unnamed]), 'no payload directory given').to.be.undefined
        expect(existsSync(other)).to.be.true
        expect(existsSync(unnamed)).to.be.true
        expect(existsSync(outside)).to.be.true
      } finally {
        rmSync(elsewhere, {force: true, recursive: true})
      }
    })

    it('returns undefined when there is no payload', function () {
      expect(readWorkerInput({}, [])).to.be.undefined
    })
  })

  describe('sweepStalePayloadFiles', function () {
    it('deletes old payload files and keeps new ones and other files', function () {
      const now = Date.now()
      const old = path.join(tmpDir, 'heroku-telemetry-old.json')
      const fresh = path.join(tmpDir, 'heroku-telemetry-fresh.json')
      const other = path.join(tmpDir, 'other-old.json')
      for (const file of [old, fresh, other]) writeFileSync(file, '{}')
      const stale = new Date(now - STALE_PAYLOAD_FILE_MS - 1000)
      utimesSync(old, stale, stale)
      utimesSync(other, stale, stale)

      sweepStalePayloadFiles(tmpDir, now)

      expect(existsSync(old)).to.be.false
      expect(existsSync(fresh)).to.be.true
      expect(existsSync(other)).to.be.true
    })

    it('ignores a payload directory it cannot read', function () {
      expect(() => sweepStalePayloadFiles(path.join(tmpDir, 'missing'))).to.not.throw()
    })
  })
})
