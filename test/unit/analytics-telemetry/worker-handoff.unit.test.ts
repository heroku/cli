import {expect} from 'chai'
import fs, {
  existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import * as sinon from 'sinon'

import {
  handOffPayload, MAX_ENV_PAYLOAD_LENGTH, PAYLOAD_ENV, readWorkerInput, STALE_PAYLOAD_FILE_MS, sweepStalePayloadFiles,
} from '../../../src/lib/analytics-telemetry/worker-handoff.js'

describe('worker hand-off', function () {
  let tmpDir: string

  beforeEach(function () {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'worker-handoff-test-'))
  })

  afterEach(function () {
    rmSync(tmpDir, {force: true, recursive: true})
  })

  describe('handOffPayload', function () {
    it('puts a small payload in the environment, keeping the rest of it', function () {
      const handoff = handOffPayload('{"small":true}', {PATH: '/bin'}, tmpDir)

      expect(handoff.args).to.deep.equal([])
      expect(handoff.env).to.deep.equal({PATH: '/bin', [PAYLOAD_ENV]: '{"small":true}'})
    })

    it('puts a payload too large for the environment in a temp file only the user can read', function () {
      const serialized = 'x'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1)
      const {args, env} = handOffPayload(serialized, {PATH: '/bin'}, tmpDir)

      expect(args).to.have.length(1)
      expect(path.dirname(args[0])).to.equal(tmpDir)
      expect(readFileSync(args[0], 'utf8')).to.equal(serialized)
      expect(env).to.deep.equal({PATH: '/bin'})
      if (process.platform !== 'win32') expect(statSync(args[0]).mode.toString(8).slice(-3)).to.equal('600')
    })

    it('does not pass on a payload the CLI itself was given', function () {
      const {env} = handOffPayload('x'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1), {[PAYLOAD_ENV]: 'stale'}, tmpDir)

      expect(env).to.not.have.property(PAYLOAD_ENV)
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

      expect(readWorkerInput(env, [], tmpDir)).to.equal('{"from":"env"}')
      expect(env).to.not.have.property(PAYLOAD_ENV)
    })

    it('reads the payload from its file and deletes the file', function () {
      const serialized = 'y'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1)
      const {args, env} = handOffPayload(serialized, {}, tmpDir)

      expect(readWorkerInput(env, args, tmpDir)).to.equal(serialized)
      expect(existsSync(args[0])).to.be.false
    })

    it('still returns the payload when the file cannot be deleted', function () {
      const serialized = 'z'.repeat(MAX_ENV_PAYLOAD_LENGTH + 1)
      const {args, env} = handOffPayload(serialized, {}, tmpDir)
      const rmSync = sinon.stub(fs, 'rmSync').throws(Object.assign(new Error('EBUSY'), {code: 'EBUSY'}))
      syncBuiltinESMExports()

      try {
        expect(readWorkerInput(env, args, tmpDir)).to.equal(serialized)
        expect(rmSync.calledOnce).to.be.true
      } finally {
        rmSync.restore()
        syncBuiltinESMExports()
      }
    })

    it('neither reads nor deletes a file that is not a payload file', function () {
      const other = path.join(tmpDir, 'other.json')
      writeFileSync(other, '{}')
      const elsewhere = mkdtempSync(path.join(os.tmpdir(), 'worker-handoff-elsewhere-'))
      const outside = path.join(elsewhere, 'heroku-telemetry-abc.json')
      writeFileSync(outside, '{}')

      try {
        expect(readWorkerInput({}, [other], tmpDir)).to.be.undefined
        expect(readWorkerInput({}, [outside], tmpDir)).to.be.undefined
        expect(existsSync(other)).to.be.true
        expect(existsSync(outside)).to.be.true
      } finally {
        rmSync(elsewhere, {force: true, recursive: true})
      }
    })

    it('returns undefined when there is no payload', function () {
      expect(readWorkerInput({}, [], tmpDir)).to.be.undefined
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

    it('ignores a temp directory it cannot read', function () {
      expect(() => sweepStalePayloadFiles(path.join(tmpDir, 'missing'))).to.not.throw()
    })
  })
})
