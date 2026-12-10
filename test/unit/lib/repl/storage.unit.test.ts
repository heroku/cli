import {expect} from 'chai'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {restore, stub} from 'sinon'

import {maxHistory, ReplStorage} from '../../../../src/lib/repl/storage.js'

describe('ReplStorage', function () {
  let dir: string
  let file: string

  beforeEach(function () {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repl-storage-'))
    file = path.join(dir, 'history')
    // Write to a temporary file instead of ~/.heroku_repl_history.
    stub(ReplStorage.prototype, 'fsCreateWriteStream' as any).callsFake((_path: unknown, options: any) => fs.createWriteStream(file, options))
  })

  afterEach(function () {
    restore()
    fs.rmSync(dir, {force: true, recursive: true})
  })

  it('keeps the history most recent first, up to the limit', function () {
    const storage = new ReplStorage()
    storage.history = Array.from({length: maxHistory}, (_, i) => `old-${i}`)
    storage.appendHistory('new')
    expect(storage.history).to.have.length(maxHistory)
    expect(storage.history[0]).to.equal('new')
    expect(storage.history.at(-1)).to.equal(`old-${maxHistory - 2}`)
  })

  it('has written every line when endHistory resolves', async function () {
    const storage = new ReplStorage()
    storage.openHistory()
    storage.appendHistory('apps:info')
    storage.appendHistory('exit')
    await storage.endHistory()
    expect(fs.readFileSync(file, 'utf8')).to.equal('apps:info\nexit\n')
  })
})
