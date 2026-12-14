import {expect} from 'chai'
import os from 'node:os'
import sinon from 'sinon'

import {redactLocalDetails, scrubErrorText} from '../../../src/lib/analytics-telemetry/telemetry-scrubbing.js'

const IDENTITY_ENV = ['COMPUTERNAME', 'LOGONSERVER', 'USER', 'USERDNSDOMAIN', 'USERDOMAIN', 'USERNAME'] as const

interface Machine {
  env?: Partial<Record<typeof IDENTITY_ENV[number], string>>
  homedir?: string
  hostname?: string
  platform?: NodeJS.Platform
  username?: string
}

describe('redactLocalDetails', function () {
  const originalPlatform = process.platform
  const originalEnv: Record<string, string | undefined> = {}

  // Pretend to be a machine with the given home, names and platform. The
  // defaults share nothing with the fixtures, so each test sees only the
  // rule it is about.
  function onMachine({
    env = {}, homedir = '/home/tester', hostname = 'build-box', platform = 'linux', username = 'tester',
  }: Machine = {}): void {
    sinon.stub(os, 'homedir').returns(homedir)
    sinon.stub(os, 'hostname').returns(hostname)
    sinon.stub(os, 'userInfo').returns({
      gid: 0, homedir, shell: null, uid: 0, username,
    })
    Object.defineProperty(process, 'platform', {value: platform})
    for (const name of IDENTITY_ENV) delete process.env[name]
    Object.assign(process.env, env)
  }

  beforeEach(function () {
    for (const name of IDENTITY_ENV) originalEnv[name] = process.env[name]
  })

  afterEach(function () {
    sinon.restore()
    Object.defineProperty(process, 'platform', {value: originalPlatform})
    for (const name of IDENTITY_ENV) {
      if (originalEnv[name] === undefined) delete process.env[name]
      else process.env[name] = originalEnv[name]
    }
  })

  describe('this user\'s home directory', function () {
    it('replaces it', function () {
      onMachine({homedir: '/srv/people/jane'})
      expect(redactLocalDetails('open /srv/people/jane/x')).to.equal('open ~/x')
    })

    it('replaces a Windows home with either slash, URL-encoded, doubled, and in any case', function () {
      onMachine({homedir: String.raw`C:\Users\jane doe`, platform: 'win32'})
      expect(redactLocalDetails(String.raw`open C:\Users\jane doe\_netrc`)).to.equal(String.raw`open ~\_netrc`)
      expect(redactLocalDetails('at file:///C:/Users/jane%20doe/a.js:1:2')).to.equal('at file:///~/a.js:1:2')
      expect(redactLocalDetails(String.raw`{ path: 'C:\\Users\\jane doe\\x' }`)).to.equal(String.raw`{ path: '~\\x' }`)
      expect(redactLocalDetails(String.raw`open c:\users\JANE DOE\x`)).to.equal(String.raw`open ~\x`)
    })

    it('replaces a home outside the usual locations', function () {
      onMachine({homedir: String.raw`\\fileserver\home\jane`, platform: 'win32'})
      expect(redactLocalDetails(String.raw`open \\fileserver\home\jane\.netrc`)).to.equal(String.raw`open ~\.netrc`)
    })
  })

  describe('other homes', function () {
    beforeEach(function () {
      onMachine()
    })

    it('replaces macOS and Linux homes, including in file URLs', function () {
      expect(redactLocalDetails('/Users/jane/x and /home/sam/y')).to.equal('~/x and ~/y')
      expect(redactLocalDetails('at file:///Users/jane/a.js:1:2')).to.equal('at file://~/a.js:1:2')
    })

    it('replaces Windows profiles with either slash, and the legacy location', function () {
      expect(redactLocalDetails(String.raw`at C:\Users\jane\AppData\a.js:1:2`)).to.equal(String.raw`at ~\AppData\a.js:1:2`)
      expect(redactLocalDetails('at file:///C:/Users/jane/a.js:1:2')).to.equal('at file:///~/a.js:1:2')
      expect(redactLocalDetails(String.raw`C:\Documents and Settings\jane\x`)).to.equal(String.raw`~\x`)
      expect(redactLocalDetails(String.raw`\\?\C:\Users\jane\x`)).to.equal(String.raw`\\?\~\x`)
    })

    it('replaces a Windows profile name that contains spaces', function () {
      expect(redactLocalDetails(String.raw`C:\Users\jane doe\AppData\x`)).to.equal(String.raw`~\AppData\x`)
      expect(redactLocalDetails(String.raw`open 'C:\Users\jane q doe'`)).to.equal('open \'~\'')
      expect(redactLocalDetails(String.raw`{ path: 'C:\\Users\\jane doe\\x' }`)).to.equal(String.raw`{ path: '~\\x' }`)
    })

    it('stops a profile name at a space when no separator follows', function () {
      expect(redactLocalDetails(String.raw`not found under C:\Users\jane and nothing else`)).to.equal('not found under ~ and nothing else')
    })

    it('replaces Windows profiles seen from WSL, Git Bash and Cygwin', function () {
      expect(redactLocalDetails('/mnt/c/Users/jane/x')).to.equal('~/x')
      expect(redactLocalDetails('/c/Users/jane/x')).to.equal('~/x')
      expect(redactLocalDetails('/cygdrive/d/Users/jane/x')).to.equal('~/x')
    })

    it('replaces WSL homes seen from Windows', function () {
      expect(redactLocalDetails(String.raw`\\wsl$\Ubuntu\home\jane\x`)).to.equal(String.raw`~\x`)
      expect(redactLocalDetails(String.raw`\\wsl.localhost\Ubuntu-22.04\home\jane\x`)).to.equal(String.raw`~\x`)
    })

    it('replaces the server, share and first folder of a UNC path', function () {
      expect(redactLocalDetails(String.raw`open \\fileserver.corp\home\jane\.netrc`)).to.equal(String.raw`open <unc>\.netrc`)
      expect(redactLocalDetails(String.raw`\\?\UNC\fileserver\users$\jane\x`)).to.equal(String.raw`<unc>\x`)
      expect(redactLocalDetails(String.raw`\\fileserver\share`)).to.equal('<unc>')
    })

    it('leaves URLs, device paths and paths outside a home alone', function () {
      const text = [
        'https://api.heroku.com/apps/x',
        String.raw`\\.\pipe\heroku-ipc`,
        String.raw`D:\work\repo\x.js`,
        '/usr/local/lib/node_modules/heroku/a.js /opt/home/x /var/Users/y',
        String.raw`%USERPROFILE%\.netrc`,
      ].join(' ')
      expect(redactLocalDetails(text)).to.equal(text)
    })
  })

  describe('this machine and user', function () {
    it('replaces the hostname, its short form, and COMPUTERNAME as whole words', function () {
      onMachine({env: {COMPUTERNAME: 'JANE-DESKTOP'}, hostname: 'janes-mbp.corp.example'})
      expect(redactLocalDetails('connect to janes-mbp.corp.example failed on janes-mbp')).to.equal('connect to <host> failed on <host>')
      expect(redactLocalDetails('JANE-DESKTOP: jane-desktop')).to.equal('<host>: <host>')
      expect(redactLocalDetails('not-janes-mbp and janes-mbp-2')).to.equal('not-janes-mbp and janes-mbp-2')
    })

    it('replaces the logon server and the domain', function () {
      onMachine({env: {LOGONSERVER: String.raw`\\DC01`, USERDNSDOMAIN: 'CORP.EXAMPLE.COM', USERDOMAIN: 'CORP'}, platform: 'win32'})
      expect(redactLocalDetails('DC01 CORP corp.example.com')).to.equal('<host> <domain> <domain>')
    })

    it('leaves names too short or too generic to identify anyone', function () {
      onMachine({env: {COMPUTERNAME: 'PC', USERDOMAIN: 'WORKGROUP'}, hostname: 'localhost'})
      expect(redactLocalDetails('PC WORKGROUP localhost')).to.equal('PC WORKGROUP localhost')
    })

    it('replaces the username as a path segment, in any directory', function () {
      onMachine({env: {USERNAME: 'jane.doe'}, platform: 'win32', username: 'jane.doe'})
      expect(redactLocalDetails(String.raw`D:\work\jane.doe\repo\x.js`)).to.equal(String.raw`D:\work\<user>\repo\x.js`)
      expect(redactLocalDetails(String.raw`CORP\JANE.DOE`)).to.equal(String.raw`CORP\<user>`)
      expect(redactLocalDetails('/srv/jane.doe')).to.equal('/srv/<user>')
    })

    it('leaves the username alone outside paths', function () {
      onMachine({username: 'deploy'})
      expect(redactLocalDetails('deploy failed: /srv/deployments/x')).to.equal('deploy failed: /srv/deployments/x')
    })

    it('matches the username case-sensitively outside Windows', function () {
      onMachine({platform: 'linux', username: 'jane.doe'})
      expect(redactLocalDetails('/srv/JANE.DOE/x /srv/jane.doe/x')).to.equal('/srv/JANE.DOE/x /srv/<user>/x')
    })

    it('still redacts paths when the hostname or user cannot be read', function () {
      onMachine()
      const hostname = os.hostname as sinon.SinonStub
      const userInfo = os.userInfo as sinon.SinonStub
      hostname.throws(new Error('ENOSYS'))
      userInfo.throws(new Error('ENOENT'))
      expect(redactLocalDetails('/Users/jane/x')).to.equal('~/x')
    })
  })

  it('is applied by scrubErrorText', function () {
    onMachine({env: {COMPUTERNAME: 'JANE-PC'}, platform: 'win32'})
    expect(scrubErrorText(String.raw`EPERM on JANE-PC: C:\Users\jane doe\x`)).to.equal(String.raw`EPERM on <host>: ~\x`)
  })
})
