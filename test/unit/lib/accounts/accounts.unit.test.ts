import {MissingCredentialError} from '@heroku/heroku-credential-manager'
import {expect} from 'chai'
import fs from 'node:fs'
import os from 'node:os'
import {
  match, restore, SinonStub, stub,
} from 'sinon'

import AccountsModule from '../../../../src/lib/accounts/accounts.js'
import {stubCredentialManager} from '../../../helpers/credential-manager-stub.js'

const STAGING_HOST = 'staging.herokudev.com'
const STAGING_API_HOST = 'api.staging.herokudev.com'
const STAGING_GIT_HOST = 'git.staging.herokudev.com'
const STAGING_SERVICE = 'heroku-cli@api.staging.herokudev.com'
const OTHER_API_HOST = 'api.other.herokudev.com'
const OTHER_SERVICE = 'heroku-cli@api.other.herokudev.com'
const HOST_ENV_VARS = ['HEROKU_HOST', 'HEROKU_API_URL', 'HEROKU_PLATFORM_HOST', 'HEROKU_GIT_HOST'] as const

describe('accounts', function () {
  let fsReaddirStub: SinonStub
  let fsReadFileStub: SinonStub
  let savedHostEnv: Partial<Record<typeof HOST_ENV_VARS[number], string>>

  beforeEach(function () {
    // Every test starts on production, whatever the shell running the tests points at
    savedHostEnv = {}
    for (const name of HOST_ENV_VARS) {
      savedHostEnv[name] = process.env[name]
      delete process.env[name]
    }

    process.env.HEROKU_NETRC_WRITE = 'true'
    fsReaddirStub = stub(fs, 'readdirSync')
    fsReadFileStub = stub(fs, 'readFileSync')
  })

  afterEach(function () {
    delete process.env.HEROKU_NETRC_WRITE
    delete process.env.HEROKU_NATIVE_STORE_WRITE
    for (const name of HOST_ENV_VARS) {
      if (savedHostEnv[name] === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = savedHostEnv[name]
      }
    }

    restore()
  })

  describe('list()', function () {
    let existsSyncStub: SinonStub

    beforeEach(function () {
      delete process.env.HEROKU_NETRC_WRITE
      stub(AccountsModule, 'getStorageConfig').returns({credentialStore: 'keychain' as any, useNetrc: false})
      existsSyncStub = stub(fs, 'existsSync')
    })

    it('should return an empty array when directory is not accessible', function () {
      fsReaddirStub.throws(new Error('Directory not found'))
      const result = AccountsModule.list()
      expect(result).to.be.an('array').that.is.empty
    })

    it('should return array of AccountEntry objects when files exist', function () {
      fsReaddirStub.returns(['account1', 'account2'])
      fsReadFileStub.withArgs(match(/account1$/), 'utf8')
        .returns('username: user1\npassword: pass1\n')
      fsReadFileStub.withArgs(match(/account2$/), 'utf8')
        .returns('username: user2\npassword: pass2\n')

      const result = AccountsModule.list()

      expect(result).to.be.an('array')
      expect(result).to.have.lengthOf(2)
      expect(result[0]).to.deep.equal({name: 'account1', username: 'user1'})
      expect(result[1]).to.deep.equal({name: 'account2', username: 'user2'})
    })

    it('should handle ruby-style symbol keys', function () {
      fsReaddirStub.returns(['account1'])
      fsReadFileStub.withArgs(match(/account1$/), 'utf8')
        .returns('{":username": "user1", ":password": "pass1"}')

      const result = AccountsModule.list()

      expect(result).to.be.an('array')
      expect(result).to.have.lengthOf(1)
      expect(result[0]).to.deep.equal({name: 'account1', username: 'user1'})
    })

    it('should filter out files without username field', function () {
      existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
      fsReaddirStub.returns(['valid', 'invalid'])
      fsReadFileStub.withArgs(match(/valid$/), 'utf8')
        .returns('username: valid@example.com\n')
      fsReadFileStub.withArgs(match(/invalid$/), 'utf8')
        .returns('other_field: value\n')

      const result = AccountsModule.list()

      expect(result).to.have.lengthOf(1)
      expect(result[0]).to.deep.equal({name: 'valid', username: 'valid@example.com'})
    })
  })

  describe('add', function () {
    let mkdirSyncStub: SinonStub
    let writeFileSyncStub: SinonStub
    let chmodSyncStub: SinonStub

    beforeEach(function () {
      mkdirSyncStub = stub(fs, 'mkdirSync')
      writeFileSyncStub = stub(fs, 'writeFileSync')
      chmodSyncStub = stub(fs, 'chmodSync')
    })

    it('should create directory with recursive option', function () {
      AccountsModule.add('test-user', 'username123', 'password123')

      expect(mkdirSyncStub.calledOnce).to.be.true
      expect(mkdirSyncStub.firstCall.args[1]).to.deep.equal({recursive: true})
    })

    it('should write credentials to file with correct format', function () {
      AccountsModule.add('test-user', 'username123', 'password123')

      expect(writeFileSyncStub.calledOnce).to.be.true
      expect(writeFileSyncStub.firstCall.args[1]).to.equal('username: username123\npassword: password123\nhost: api.heroku.com\n')
      expect(writeFileSyncStub.firstCall.args[2]).to.equal('utf8')
    })

    it('should set correct file permissions', function () {
      AccountsModule.add('test-user', 'username123', 'password123')

      expect(chmodSyncStub.calledOnce).to.be.true
      expect(chmodSyncStub.firstCall.args[1]).to.equal(0o600)
    })

    it('should throw error if directory creation fails', function () {
      mkdirSyncStub.throws(new Error('Directory creation failed'))

      expect(() => AccountsModule.add('test-user', 'username123', 'password123')).to.throw()
    })

    it('should write only username when password is undefined (keychain-mode)', function () {
      AccountsModule.add('test-user', 'username123')

      expect(writeFileSyncStub.calledOnce).to.be.true
      expect(writeFileSyncStub.firstCall.args[1]).to.equal('username: username123\nhost: api.heroku.com\n')
      expect(writeFileSyncStub.firstCall.args[2]).to.equal('utf8')
    })

    it('records the API host the alias was added on', function () {
      process.env.HEROKU_HOST = STAGING_HOST
      AccountsModule.add('test-user', 'username123', 'password123')

      expect(writeFileSyncStub.firstCall.args[1]).to.equal(`username: username123\npassword: password123\nhost: ${STAGING_API_HOST}\n`)
    })

    it('should write username and password when password is provided (netrc-mode)', function () {
      AccountsModule.add('test-user', 'username123', 'password123')

      expect(writeFileSyncStub.calledOnce).to.be.true
      expect(writeFileSyncStub.firstCall.args[1]).to.equal('username: username123\npassword: password123\nhost: api.heroku.com\n')
      expect(writeFileSyncStub.firstCall.args[2]).to.equal('utf8')
    })
  })

  describe('set()', function () {
    describe('with credentialStore', function () {
      let writeLoginStateStub: SinonStub
      let existsSyncStub: SinonStub
      let getAuthStub: SinonStub
      let credStub: ReturnType<typeof stubCredentialManager>
      let fakeNetrc: {machines: Record<string, {login: string, password: string}>, save: SinonStub}

      function setNetrc(value: typeof fakeNetrc | undefined) {
        (AccountsModule as unknown as {netrc: typeof fakeNetrc | undefined}).netrc = value
      }

      function stubAliasFile(alias: string, email: string) {
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        existsSyncStub.withArgs(match(new RegExp(`${alias}$`))).returns(true)
        fsReadFileStub.withArgs(match(new RegExp(`${alias}$`)), 'utf8').returns(`username: ${email}\n`)
      }

      beforeEach(function () {
        stub(AccountsModule, 'getStorageConfig').returns({credentialStore: 'keychain' as any, useNetrc: false})
        writeLoginStateStub = stub(AccountsModule, 'writeLoginState').resolves()
        existsSyncStub = stub(fs, 'existsSync')
        stub(os, 'homedir').returns('/user/home')
        getAuthStub = stub().callsFake(async (account: string) => ({account, token: 'token'}))
        credStub = stubCredentialManager({getAuth: getAuthStub})
        fakeNetrc = {machines: {}, save: stub().resolves()}
        setNetrc(fakeNetrc)
      })

      afterEach(function () {
        credStub.restore()
        setNetrc(null as unknown as typeof fakeNetrc)
      })

      it('calls writeLoginState with email from alias file but does not write to netrc', async function () {
        const account = {name: 'production', username: 'prod@example.com'}
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        existsSyncStub.withArgs(match(/production$/)).returns(true)
        fsReadFileStub.withArgs(match(/production$/), 'utf8')
          .returns('username: prod@example.com\npassword: secret\n')

        await AccountsModule.set(account, '/data/heroku')

        expect(writeLoginStateStub.calledOnce).to.be.true
        expect(writeLoginStateStub.firstCall.args[0]).to.deep.equal({dataDir: '/data/heroku', service: 'heroku-cli'})
        expect(writeLoginStateStub.firstCall.args[1]).to.equal('prod@example.com')
        expect(getAuthStub.calledOnceWithExactly('prod@example.com', 'api.heroku.com', 'heroku-cli')).to.be.true
        expect(fakeNetrc.machines['api.heroku.com']).to.be.undefined
        expect(fakeNetrc.machines['git.heroku.com']).to.be.undefined
        expect(fakeNetrc.save.called).to.be.false
      })

      it('throws error when alias file does not exist', async function () {
        const account = {name: 'nonexistent', username: 'user@example.com'}
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        existsSyncStub.withArgs(match(/nonexistent$/)).returns(false)
        fsReadFileStub.withArgs(match(/nonexistent$/), 'utf8')
          .throws(new Error('ENOENT: no such file or directory'))

        await expect(AccountsModule.set(account, '/data/heroku'))
          .to.be.rejectedWith('We can\'t find the alias file for nonexistent.')
      })

      it('writes email to login.json not alias name', async function () {
        const account = {name: 'production', username: 'prod@example.com'}
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        existsSyncStub.withArgs(match(/production$/)).returns(true)
        fsReadFileStub.withArgs(match(/production$/), 'utf8')
          .returns('username: prod@example.com\n')

        await AccountsModule.set(account, '/data/heroku')

        // Verify it writes EMAIL not alias
        expect(writeLoginStateStub.firstCall.args[1]).to.equal('prod@example.com')
        expect(writeLoginStateStub.firstCall.args[1]).to.not.equal('production')
      })

      it('checks the credential and writes the login state for the current API host', async function () {
        process.env.HEROKU_HOST = STAGING_HOST
        stubAliasFile('staging', 'staff@example.com')

        await AccountsModule.set({name: 'staging', username: 'staff@example.com'}, '/data/heroku')

        expect(getAuthStub.calledOnceWithExactly('staff@example.com', STAGING_API_HOST, STAGING_SERVICE)).to.be.true
        expect(writeLoginStateStub.calledOnce).to.be.true
        expect(writeLoginStateStub.firstCall.args).to.deep.equal([{dataDir: '/data/heroku', service: STAGING_SERVICE}, 'staff@example.com'])
      })

      it('fails without writing login state when the account has no credential for the current API host', async function () {
        process.env.HEROKU_HOST = STAGING_HOST
        stubAliasFile('production', 'prod@example.com')
        getAuthStub.rejects(new MissingCredentialError('No auth found'))

        await expect(AccountsModule.set({name: 'production', username: 'prod@example.com'}, '/data/heroku'))
          .to.be.rejectedWith(`production (prod@example.com) isn't logged in to ${STAGING_API_HOST}. Run heroku login to add it.`)
        expect(writeLoginStateStub.called).to.be.false
      })

      it('propagates a credential store error other than a missing credential', async function () {
        stubAliasFile('production', 'prod@example.com')
        getAuthStub.rejects(new Error('keychain locked'))

        await expect(AccountsModule.set({name: 'production', username: 'prod@example.com'}, '/data/heroku'))
          .to.be.rejectedWith('keychain locked')
        expect(writeLoginStateStub.called).to.be.false
      })

      it('fails without writing login state when the stored credential has an empty token', async function () {
        stubAliasFile('production', 'prod@example.com')
        getAuthStub.resolves({account: 'prod@example.com', token: ''})

        await expect(AccountsModule.set({name: 'production', username: 'prod@example.com'}, '/data/heroku'))
          .to.be.rejectedWith('production (prod@example.com) isn\'t logged in to api.heroku.com. Run heroku login to add it.')
        expect(writeLoginStateStub.called).to.be.false
      })

      it('checks the credential for an API host set with HEROKU_API_URL', async function () {
        process.env.HEROKU_API_URL = `https://${OTHER_API_HOST}`
        stubAliasFile('other', 'staff@example.com')

        await AccountsModule.set({name: 'other', username: 'staff@example.com'}, '/data/heroku')

        expect(getAuthStub.calledOnceWithExactly('staff@example.com', OTHER_API_HOST, OTHER_SERVICE)).to.be.true
        expect(writeLoginStateStub.firstCall.args).to.deep.equal([{dataDir: '/data/heroku', service: OTHER_SERVICE}, 'staff@example.com'])
      })
    })

    describe('with useNetrc and account name', function () {
      let fakeNetrc: {machines: Record<string, {login: string, password: string}>, save: SinonStub}

      function setNetrc(value: typeof fakeNetrc | undefined) {
        (AccountsModule as unknown as {netrc: typeof fakeNetrc | undefined}).netrc = value
      }

      beforeEach(function () {
        stub(AccountsModule, 'getStorageConfig').returns({credentialStore: null, useNetrc: true})
        fakeNetrc = {machines: {}, save: stub().resolves()}
        setNetrc(fakeNetrc)
        fsReadFileStub.withArgs(match(/my-account$/), 'utf8')
          .returns('username: user@example.com\npassword: secret\n')
      })

      afterEach(function () {
        setNetrc(null as unknown as typeof fakeNetrc)
      })

      it('writes credentials to api.heroku.com and git.heroku.com machines', async function () {
        const account = {name: 'my-account', username: 'user@example.com'}
        await AccountsModule.set(account, '/data/heroku')

        expect(fakeNetrc.machines['api.heroku.com']).to.deep.equal({login: 'user@example.com', password: 'secret'})
        expect(fakeNetrc.machines['git.heroku.com']).to.deep.equal({login: 'user@example.com', password: 'secret'})
      })

      it('saves the netrc file', async function () {
        const account = {name: 'my-account', username: 'user@example.com'}
        await AccountsModule.set(account, '/data/heroku')

        expect(fakeNetrc.save.calledOnce).to.be.true
      })

      it('does not update netrc when account has no name', async function () {
        const account = {username: 'user@example.com'}
        await AccountsModule.set(account, '/data/heroku')

        expect(fakeNetrc.save.called).to.be.false
      })

      it('refuses an alias saved without a token (added in keychain mode)', async function () {
        fsReadFileStub.withArgs(match(/keychain-alias$/), 'utf8')
          .returns('username: user@example.com\n')
        const account = {name: 'keychain-alias', username: 'user@example.com'}

        await expect(AccountsModule.set(account, '/data/heroku'))
          .to.be.rejectedWith('keychain-alias has no saved token. Run heroku login to log in as user@example.com.')
        expect(fakeNetrc.machines).to.deep.equal({})
        expect(fakeNetrc.save.called).to.be.false
      })

      it('throws when the alias file does not exist', async function () {
        fsReadFileStub.withArgs(match(/missing$/), 'utf8').throws(new Error('ENOENT'))

        await expect(AccountsModule.set({name: 'missing', username: 'user@example.com'}, '/data/heroku'))
          .to.be.rejectedWith('We can\'t find the alias file for missing.')
        expect(fakeNetrc.save.called).to.be.false
      })

      it('uses a legacy Ruby-symbol alias file with no recorded host on production', async function () {
        fsReadFileStub.withArgs(match(/legacy$/), 'utf8')
          .returns('{":username": "legacy@example.com", ":password": "legacy-token"}')

        await AccountsModule.set({name: 'legacy', username: 'legacy@example.com'}, '/data/heroku')

        expect(fakeNetrc.machines).to.deep.equal({
          'api.heroku.com': {login: 'legacy@example.com', password: 'legacy-token'},
          'git.heroku.com': {login: 'legacy@example.com', password: 'legacy-token'},
        })
      })

      it('refuses a legacy Ruby-symbol alias file with no recorded host on another API host', async function () {
        process.env.HEROKU_HOST = STAGING_HOST
        fsReadFileStub.withArgs(match(/legacy$/), 'utf8')
          .returns('{":username": "legacy@example.com", ":password": "legacy-token"}')

        await expect(AccountsModule.set({name: 'legacy', username: 'legacy@example.com'}, '/data/heroku'))
          .to.be.rejectedWith(`legacy was added for api.heroku.com, but the CLI is using ${STAGING_API_HOST}.`)
        expect(fakeNetrc.save.called).to.be.false
      })

      it('matches the recorded host case-insensitively', async function () {
        process.env.HEROKU_HOST = STAGING_HOST
        fsReadFileStub.withArgs(match(/staging-account$/), 'utf8')
          .returns('username: staff@example.com\npassword: staging-token\nhost: API.Staging.HerokuDev.com\n')

        await AccountsModule.set({name: 'staging-account', username: 'staff@example.com'}, '/data/heroku')

        expect(fakeNetrc.machines[STAGING_API_HOST]).to.deep.equal({login: 'staff@example.com', password: 'staging-token'})
        expect(fakeNetrc.save.calledOnce).to.be.true
      })

      it('writes the current API and Git host machines for an alias added on that host', async function () {
        process.env.HEROKU_HOST = STAGING_HOST
        fsReadFileStub.withArgs(match(/staging-account$/), 'utf8')
          .returns(`username: staff@example.com\npassword: staging-token\nhost: ${STAGING_API_HOST}\n`)

        await AccountsModule.set({name: 'staging-account', username: 'staff@example.com'}, '/data/heroku')

        expect(fakeNetrc.machines).to.deep.equal({
          [STAGING_API_HOST]: {login: 'staff@example.com', password: 'staging-token'},
          [STAGING_GIT_HOST]: {login: 'staff@example.com', password: 'staging-token'},
        })
        expect(fakeNetrc.save.calledOnce).to.be.true
      })

      it('writes only the API machine when the API host has no matching Git host', async function () {
        process.env.HEROKU_API_URL = 'https://api.other.herokudev.com'
        fsReadFileStub.withArgs(match(/other-account$/), 'utf8')
          .returns('username: staff@example.com\npassword: other-token\nhost: api.other.herokudev.com\n')

        await AccountsModule.set({name: 'other-account', username: 'staff@example.com'}, '/data/heroku')

        expect(fakeNetrc.machines).to.deep.equal({
          'api.other.herokudev.com': {login: 'staff@example.com', password: 'other-token'},
        })
      })

      it('refuses an alias with no recorded host (production) on another API host', async function () {
        process.env.HEROKU_HOST = STAGING_HOST

        await expect(AccountsModule.set({name: 'my-account', username: 'user@example.com'}, '/data/heroku'))
          .to.be.rejectedWith(`my-account was added for api.heroku.com, but the CLI is using ${STAGING_API_HOST}. Point the CLI at api.heroku.com, then run this again.`)
        expect(fakeNetrc.save.called).to.be.false
      })

      it('refuses an alias added on another API host', async function () {
        fsReadFileStub.withArgs(match(/staging-account$/), 'utf8')
          .returns(`username: staff@example.com\npassword: staging-token\nhost: ${STAGING_API_HOST}\n`)

        await expect(AccountsModule.set({name: 'staging-account', username: 'staff@example.com'}, '/data/heroku'))
          .to.be.rejectedWith(`staging-account was added for ${STAGING_API_HOST}, but the CLI is using api.heroku.com.`)
        expect(fakeNetrc.machines).to.deep.equal({})
        expect(fakeNetrc.save.called).to.be.false
      })
    })
  })

  describe('currentNetrc()', function () {
    let fakeNetrc: {machines: Record<string, {login: string, password: string}>, save: SinonStub}

    function setNetrc(value: typeof fakeNetrc | undefined) {
      (AccountsModule as unknown as {netrc: typeof fakeNetrc | undefined}).netrc = value
    }

    beforeEach(function () {
      fakeNetrc = {machines: {}, save: stub().resolves()}
      setNetrc(fakeNetrc)
      fsReadFileStub.withArgs(match(/my-account$/), 'utf8')
        .returns('username: user@example.com\npassword: secret\n')
      fsReaddirStub.returns(['my-account', 'other-account'])
      fsReadFileStub.withArgs(match(/other-account$/), 'utf8')
        .returns('username: other@example.com\npassword: secret\n')
    })

    afterEach(function () {
      setNetrc(null as unknown as typeof fakeNetrc)
    })

    it('returns account name when api.heroku.com machine exists and matches', async function () {
      fakeNetrc.machines['api.heroku.com'] = {login: 'user@example.com', password: 'secret'}

      const result = await AccountsModule.currentNetrc()

      expect(result).to.equal('my-account')
    })

    it('returns null when api.heroku.com machine does not exist', async function () {
      const result = await AccountsModule.currentNetrc()

      expect(result).to.equal(null)
    })

    it('returns null when no account matches the login', async function () {
      fakeNetrc.machines['api.heroku.com'] = {login: 'nomatch@example.com', password: 'secret'}

      const result = await AccountsModule.currentNetrc()

      expect(result).to.equal(null)
    })

    it('reads the machine for the current API host', async function () {
      process.env.HEROKU_HOST = STAGING_HOST
      fakeNetrc.machines['api.heroku.com'] = {login: 'user@example.com', password: 'secret'}
      fakeNetrc.machines[STAGING_API_HOST] = {login: 'other@example.com', password: 'secret'}

      const result = await AccountsModule.currentNetrc()

      expect(result).to.equal('other-account')
    })
  })

  describe('current() with credentialStore', function () {
    beforeEach(function () {
      stub(AccountsModule, 'getStorageConfig').returns({credentialStore: 'keychain' as any, useNetrc: false})
      fsReaddirStub.returns(['my-account', 'other-account'])
      fsReadFileStub.withArgs(match(/my-account$/), 'utf8').returns('username: user@example.com\n')
      fsReadFileStub.withArgs(match(/other-account$/), 'utf8').returns('username: other@example.com\n')
    })

    it('returns the alias for the account the API client is authenticated as', async function () {
      const heroku = {getAuthEntry: stub().resolves({account: 'other@example.com', token: 'token'})}

      expect(await AccountsModule.current(heroku as any)).to.equal('other-account')
    })

    it('returns null when no alias matches the authenticated account', async function () {
      const heroku = {getAuthEntry: stub().resolves({account: 'nomatch@example.com', token: 'token'})}

      expect(await AccountsModule.current(heroku as any)).to.equal(null)
    })

    it('returns null when the API client has no credential', async function () {
      const heroku = {getAuthEntry: stub().resolves()}

      expect(await AccountsModule.current(heroku as any)).to.equal(null)
    })
  })

  describe('getAliasEmail()', function () {
    let existsSyncStub: SinonStub

    beforeEach(function () {
      existsSyncStub = stub(fs, 'existsSync')
      stub(os, 'homedir').returns('/user/home')
    })

    it('should return email when valid alias file exists', function () {
      existsSyncStub.returns(false)
      existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
      existsSyncStub.withArgs(match(/production$/)).returns(true)
      fsReadFileStub.withArgs(match(/production$/), 'utf8')
        .returns('username: user@example.com\n')

      const email = (AccountsModule as any).getAliasEmail('production')

      expect(email).to.equal('user@example.com')
    })

    it('should return undefined when alias file does not exist', function () {
      existsSyncStub.returns(false)
      existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
      existsSyncStub.withArgs(match(/nonexistent$/)).returns(false)

      const email = (AccountsModule as any).getAliasEmail('nonexistent')

      expect(email).to.be.undefined
    })

    it('should handle ruby-style symbol keys', function () {
      existsSyncStub.returns(false)
      existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
      existsSyncStub.withArgs(match(/legacy$/)).returns(true)
      fsReadFileStub.withArgs(match(/legacy$/), 'utf8')
        .returns('{":username": "legacy@example.com"}')

      const email = (AccountsModule as any).getAliasEmail('legacy')

      expect(email).to.equal('legacy@example.com')
    })

    it('should return undefined when file exists but username is missing', function () {
      existsSyncStub.returns(false)
      existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
      existsSyncStub.withArgs(match(/invalid$/)).returns(true)
      fsReadFileStub.withArgs(match(/invalid$/), 'utf8')
        .returns('other_field: value\n')

      const email = (AccountsModule as any).getAliasEmail('invalid')

      expect(email).to.be.undefined
    })

    it('should return undefined when file is malformed', function () {
      existsSyncStub.returns(false)
      existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
      existsSyncStub.withArgs(match(/malformed$/)).returns(true)
      fsReadFileStub.withArgs(match(/malformed$/), 'utf8')
        .throws(new Error('Parse error'))

      const email = (AccountsModule as any).getAliasEmail('malformed')

      expect(email).to.be.undefined
    })

    it('should use legacy .heroku directory when it exists', function () {
      existsSyncStub.returns(false)
      existsSyncStub.withArgs('/user/home/.heroku').returns(true)
      existsSyncStub.withArgs(match(/production$/)).returns(true)
      fsReadFileStub.withArgs(match(/production$/), 'utf8')
        .returns('username: user@example.com\n')

      const email = (AccountsModule as any).getAliasEmail('production')

      expect(email).to.equal('user@example.com')
    })
  })

  describe('remove', function () {
    let unlinkStub: SinonStub
    let existsSyncStub: SinonStub

    beforeEach(function () {
      unlinkStub = stub(fs, 'unlinkSync')
      stub(os, 'homedir').returns('/user/home')
      existsSyncStub = stub(fs, 'existsSync')
    })

    it('should remove the alias file when no credential store', async function () {
      const accountName = 'test-account'
      existsSyncStub.returns(false)

      await AccountsModule.remove(accountName)

      expect(unlinkStub.calledOnce).to.be.true
      expect(unlinkStub.firstCall.args[0]).to.match(/test-account$/)
    })

    describe('with credentialStore', function () {
      let credStub: ReturnType<typeof stubCredentialManager>
      let removeAuthStub: SinonStub

      beforeEach(function () {
        removeAuthStub = stub().resolves()
        credStub = stubCredentialManager({
          removeAuth: removeAuthStub,
        })
        stub(AccountsModule, 'getStorageConfig').returns({credentialStore: 'keychain' as any, useNetrc: false})
      })

      afterEach(function () {
        credStub.restore()
      })

      it('should remove account from keychain and delete alias file', async function () {
        const alias = 'production'
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        existsSyncStub.withArgs(match(/production$/)).returns(true)
        fsReadFileStub.withArgs(match(/production$/), 'utf8')
          .returns('username: prod@example.com\n')

        await AccountsModule.remove(alias)

        expect(removeAuthStub.calledOnce).to.be.true
        expect(removeAuthStub.firstCall.args[0]).to.equal('prod@example.com')
        expect(removeAuthStub.firstCall.args[1]).to.deep.equal(['api.heroku.com', 'git.heroku.com'])
        expect(removeAuthStub.firstCall.args[2]).to.equal('heroku-cli')
        expect(unlinkStub.calledOnce).to.be.true
        expect(unlinkStub.firstCall.args[0]).to.match(/production$/)
      })

      it('removes the credential for the current API host only', async function () {
        process.env.HEROKU_HOST = STAGING_HOST
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        fsReadFileStub.withArgs(match(/staging$/), 'utf8')
          .returns(`username: staff@example.com\nhost: ${STAGING_API_HOST}\n`)

        await AccountsModule.remove('staging')

        expect(removeAuthStub.calledOnce).to.be.true
        expect(removeAuthStub.firstCall.args.slice(0, 3)).to.deep.equal(['staff@example.com', [STAGING_API_HOST, STAGING_GIT_HOST], STAGING_SERVICE])
        expect(unlinkStub.calledOnce).to.be.true
      })

      it('removes only the API host credential when the API host has no matching Git host', async function () {
        process.env.HEROKU_API_URL = `https://${OTHER_API_HOST}`
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        fsReadFileStub.withArgs(match(/other$/), 'utf8')
          .returns(`username: staff@example.com\nhost: ${OTHER_API_HOST}\n`)

        await AccountsModule.remove('other')

        expect(removeAuthStub.firstCall.args.slice(0, 3)).to.deep.equal(['staff@example.com', [OTHER_API_HOST], OTHER_SERVICE])
      })

      it('refuses an alias with no recorded host (production) on another API host', async function () {
        process.env.HEROKU_HOST = STAGING_HOST
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        fsReadFileStub.withArgs(match(/production$/), 'utf8')
          .returns('username: prod@example.com\n')

        await expect(AccountsModule.remove('production'))
          .to.be.rejectedWith(`production was added for api.heroku.com, but the CLI is using ${STAGING_API_HOST}. Point the CLI at api.heroku.com, then run this again.`)
        expect(removeAuthStub.called).to.be.false
        expect(unlinkStub.called).to.be.false
      })

      it('refuses an alias added on another API host', async function () {
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        fsReadFileStub.withArgs(match(/staging$/), 'utf8')
          .returns(`username: staff@example.com\nhost: ${STAGING_API_HOST}\n`)

        await expect(AccountsModule.remove('staging'))
          .to.be.rejectedWith(`staging was added for ${STAGING_API_HOST}, but the CLI is using api.heroku.com.`)
        expect(removeAuthStub.called).to.be.false
        expect(unlinkStub.called).to.be.false
      })

      it('throws without touching the credential store when the alias file has no username', async function () {
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        fsReadFileStub.withArgs(match(/invalid$/), 'utf8').returns('other_field: value\n')

        await expect(AccountsModule.remove('invalid')).to.be.rejectedWith('We can\'t find the alias file for invalid.')
        expect(removeAuthStub.called).to.be.false
        expect(unlinkStub.called).to.be.false
      })

      it('should throw an error if removeAuth fails', async function () {
        const alias = 'production'
        existsSyncStub.withArgs('/user/home/.config/heroku').returns(false)
        existsSyncStub.withArgs(match(/production$/)).returns(true)
        fsReadFileStub.withArgs(match(/production$/), 'utf8')
          .returns('username: prod@example.com\n')
        const error = new Error('Keychain removal failed')
        removeAuthStub.rejects(error)

        await expect(AccountsModule.remove(alias)).to.be.rejectedWith('Keychain removal failed')
      })
    })

    describe('with netrc mode', function () {
      beforeEach(function () {
        stub(AccountsModule, 'getStorageConfig').returns({credentialStore: null, useNetrc: true})
      })

      it('should remove alias file', async function () {
        const alias = 'netrc-account'
        existsSyncStub.returns(false)

        await AccountsModule.remove(alias)

        expect(unlinkStub.calledOnce).to.be.true
        expect(unlinkStub.firstCall.args[0]).to.match(/netrc-account$/)
      })
    })
  })
})
