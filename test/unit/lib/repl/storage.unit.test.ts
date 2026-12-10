import {expect} from 'chai'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {maxHistory, ReplStorage} from '../../../../src/lib/repl/storage.js'

describe('ReplStorage', function () {
  let dir: string
  let dataDir: string
  let home: string

  beforeEach(function () {
    // A temporary data directory and home, instead of the real ones.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repl-storage-'))
    dataDir = path.join(dir, 'data', 'heroku')
    home = path.join(dir, 'home')
    fs.mkdirSync(home)
  })

  afterEach(function () {
    fs.rmSync(dir, {force: true, recursive: true})
  })

  it('keeps the history most recent first, up to the limit', function () {
    const storage = new ReplStorage(dataDir, home)
    storage.history = Array.from({length: maxHistory}, (_, i) => `old-${i}`)
    storage.appendHistory('new')
    expect(storage.history).to.have.length(maxHistory)
    expect(storage.history[0]).to.equal('new')
    expect(storage.history.at(-1)).to.equal(`old-${maxHistory - 2}`)
  })

  it('has written every line to the data directory when endHistory resolves', async function () {
    const storage = new ReplStorage(dataDir, home)
    storage.openHistory()
    storage.appendHistory('apps:info')
    storage.appendHistory('exit')
    await storage.endHistory()
    expect(fs.readFileSync(path.join(dataDir, 'repl_history'), 'utf8')).to.equal('apps:info\nexit\n')
  })

  it('saves the set values in the data directory, creating it', function () {
    new ReplStorage(dataDir, home).writeSetValues(new Map([['app', 'myapp']]))
    expect(fs.readFileSync(path.join(dataDir, 'repl_state.json'), 'utf8')).to.equal('{"app":"myapp"}')
    expect(new ReplStorage(dataDir, home).readSetValues()).to.deep.equal({app: 'myapp'})
  })

  // The files used to be ~/.heroku_repl_history and ~/.heroku_repl_state.
  it('copies the history from the home directory once, and keeps adding to the copy', async function () {
    fs.writeFileSync(path.join(home, '.heroku_repl_history'), 'older\nold\n')

    const storage = new ReplStorage(dataDir, home)
    storage.loadHistory()
    expect(storage.history).to.deep.equal(['old', 'older'])
    storage.openHistory()
    storage.appendHistory('new')
    await storage.endHistory()

    expect(fs.readFileSync(path.join(dataDir, 'repl_history'), 'utf8')).to.equal('older\nold\nnew\n')
    expect(fs.readFileSync(path.join(home, '.heroku_repl_history'), 'utf8')).to.equal('older\nold\n')

    const next = new ReplStorage(dataDir, home)
    next.loadHistory()
    expect(next.history).to.deep.equal(['new', 'old', 'older'])
  })

  it('reads the set values from the home directory until they are saved in the data directory', function () {
    fs.writeFileSync(path.join(home, '.heroku_repl_state'), '{"app":"old-app"}')
    expect(new ReplStorage(dataDir, home).readSetValues()).to.deep.equal({app: 'old-app'})

    new ReplStorage(dataDir, home).writeSetValues(new Map([['app', 'new-app']]))
    expect(new ReplStorage(dataDir, home).readSetValues()).to.deep.equal({app: 'new-app'})
    expect(fs.readFileSync(path.join(home, '.heroku_repl_state'), 'utf8')).to.equal('{"app":"old-app"}')
  })
})
