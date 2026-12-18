import {Scrubber} from '@heroku/js-blanket'
import {expect} from 'chai'
import os from 'node:os'
import sinon from 'sinon'

import {
  LOCAL_DETAILS_RULE, LOCAL_PATHS_RULE, redactLocalDetails, scrubErrorText,
} from '../../../src/lib/analytics-telemetry/telemetry-scrubbing.js'
import {onMachine, saveMachine} from '../../helpers/fake-machine.js'

describe('local detail scrubbing', function () {
  let restoreMachine: () => void

  beforeEach(function () {
    restoreMachine = saveMachine()
  })

  afterEach(function () {
    restoreMachine()
  })

  describe('redactLocalDetails', function () {
    describe('this user\'s home directory', function () {
      it('replaces it', function () {
        onMachine({homedir: '/srv/people/jane'})
        expect(redactLocalDetails('open /srv/people/jane/x')).to.equal('open ~/x')
      })

      it('keeps the path in a file URL under it', function () {
        onMachine({homedir: '/home/jane'})
        expect(redactLocalDetails('at file:///home/jane/proj/x.js:1:2')).to.equal('at file://~/proj/x.js:1:2')
      })

      // Outside C:\Users, so only the home step can produce these.
      it('replaces a Windows home with either slash, URL-encoded, doubled, and in any case', function () {
        onMachine({homedir: String.raw`D:\people\jane doe`, platform: 'win32'})
        expect(redactLocalDetails(String.raw`open D:\people\jane doe\_netrc`)).to.equal(String.raw`open ~\_netrc`)
        expect(redactLocalDetails('at D:/people/jane doe/a.js:1:2')).to.equal('at ~/a.js:1:2')
        expect(redactLocalDetails('at file:///D:/people/jane%20doe/a.js:1:2')).to.equal('at file:///~/a.js:1:2')
        expect(redactLocalDetails(String.raw`{ path: 'D:\\people\\jane doe\\x' }`)).to.equal(String.raw`{ path: '~\\x' }`)
        expect(redactLocalDetails(String.raw`open d:\PEOPLE\Jane Doe\x`)).to.equal(String.raw`open ~\x`)
      })

      it('matches it case-sensitively outside Windows', function () {
        onMachine({homedir: '/srv/people/jane'})
        expect(redactLocalDetails('/srv/People/jane/x')).to.equal('/srv/People/jane/x')
      })

      it('matches it literally, not as a pattern', function () {
        onMachine({homedir: String.raw`D:\data\dave (work)`, platform: 'win32'})
        expect(redactLocalDetails(String.raw`open D:\data\dave (work)\x`)).to.equal(String.raw`open ~\x`)
      })

      it('replaces it only up to a separator', function () {
        onMachine({homedir: '/srv/people/jane/'})
        expect(redactLocalDetails('/srv/people/janet/x /srv/people/jane/x /srv/people/jane')).to.equal('/srv/people/janet/x ~/x ~')
      })

      it('ignores a root home', function () {
        onMachine({homedir: '/'})
        expect(redactLocalDetails('/etc/x')).to.equal('/etc/x')
        sinon.restore()
        onMachine({homedir: 'C:\\', platform: 'win32'})
        expect(redactLocalDetails(String.raw`C:\work\x`)).to.equal(String.raw`C:\work\x`)
      })

      it('replaces a home on a file share', function () {
        onMachine({homedir: String.raw`\\fileserver\home\jane`, platform: 'win32'})
        expect(redactLocalDetails(String.raw`open \\fileserver\home\jane\.netrc`)).to.equal(String.raw`open ~\.netrc`)
      })
    })

    describe('other homes', function () {
      beforeEach(function () {
        onMachine()
      })

      it('replaces macOS and Linux homes, including in file URLs and before a line number', function () {
        expect(redactLocalDetails('/Users/jane/x and /home/sam/y')).to.equal('~/x and ~/y')
        expect(redactLocalDetails('at file:///Users/jane/a.js:1:2')).to.equal('at file://~/a.js:1:2')
        expect(redactLocalDetails('/home/jane:12:3')).to.equal('~:12:3')
      })

      it('replaces Windows profiles with either slash, in any case, and the legacy location', function () {
        expect(redactLocalDetails(String.raw`at C:\Users\jane\AppData\a.js:1:2`)).to.equal(String.raw`at ~\AppData\a.js:1:2`)
        expect(redactLocalDetails('at file:///C:/Users/jane/a.js:1:2')).to.equal('at file:///~/a.js:1:2')
        expect(redactLocalDetails(String.raw`c:\USERS\jane\x`)).to.equal(String.raw`~\x`)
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
        expect(redactLocalDetails('/MNT/C/users/jane/x')).to.equal('~/x')
        expect(redactLocalDetails('/c/Users/jane/x')).to.equal('~/x')
        expect(redactLocalDetails('/cygdrive/d/Users/jane/x')).to.equal('~/x')
        expect(redactLocalDetails('open /mnt/c/Users/Jane Doe/x failed')).to.equal('open ~/x failed')
      })

      it('replaces WSL homes seen from Windows', function () {
        expect(redactLocalDetails(String.raw`\\wsl$\Ubuntu\home\jane\x`)).to.equal(String.raw`~\x`)
        expect(redactLocalDetails(String.raw`\\wsl.localhost\Ubuntu-22.04\home\jane\x`)).to.equal(String.raw`~\x`)
      })

      it('replaces a whole UNC path, in any of its forms', function () {
        expect(redactLocalDetails(String.raw`open \\fileserver.corp\home\jane\.netrc failed`)).to.equal('open <unc> failed')
        expect(redactLocalDetails(String.raw`open \\srv\c$\Users\jane\x`)).to.equal('open <unc>')
        expect(redactLocalDetails(String.raw`\\?\UNC\fileserver\users$\jane\x`)).to.equal('<unc>')
        expect(redactLocalDetails(String.raw`\\fileserver\share`)).to.equal('<unc>')
        expect(redactLocalDetails('open //srv/dfs/home/jane/x')).to.equal('open <unc>')
        expect(redactLocalDetails('at file://srv/share/jane/a.js:1:2')).to.equal('at file:<unc>:1:2')
        expect(redactLocalDetails('at file:////srv/share/jane/a.js:1:2')).to.equal('at file:<unc>:1:2')
        expect(redactLocalDetails('smb://srv/share/jane/x')).to.equal('smb:<unc>')
        expect(redactLocalDetails(String.raw`{path: '\\\\srv\\share\\jane\\x'}`)).to.equal("{path: '<unc>'}")
        expect(redactLocalDetails(String.raw`\\srv/share/jane/x and //srv\share\jane`)).to.equal('<unc> and <unc>')
        expect(redactLocalDetails(String.raw`open \\JANE-PC\share\jane doe\x failed`)).to.equal('open <unc> failed')
        expect(redactLocalDetails(String.raw`open \\srv\My Share\jane\x failed`)).to.equal('open <unc> failed')
      })

      it('leaves URLs, device paths and paths outside a home alone', function () {
        const text = [
          'https://api.heroku.com/apps/x',
          'file:///opt/heroku/a.js',
          String.raw`\\.\pipe\heroku-ipc`,
          String.raw`\\\\.\\pipe\\heroku-ipc`,
          String.raw`'D:\\work\\repo\\x.js' 'src\\lib\\x.js'`,
          String.raw`D:\work\repo\x.js`,
          String.raw`xC:\Users\jane`,
          '/usr/local/lib/node_modules/heroku/a.js /opt/home/x /var/Users/y /opt/c/Users/jane',
          String.raw`%USERPROFILE%\.netrc`,
        ].join(' ')
        expect(redactLocalDetails(text)).to.equal(text)
      })
    })

    describe('this machine', function () {
      it('replaces the hostname, its short form, and COMPUTERNAME as whole words', function () {
        onMachine({env: {COMPUTERNAME: 'JANE-DESKTOP'}, hostname: 'janes-mbp.corp.example'})
        expect(redactLocalDetails('connect to janes-mbp.corp.example failed on janes-mbp')).to.equal('connect to <host> failed on <host>')
        expect(redactLocalDetails('JANE-DESKTOP: jane-desktop')).to.equal('<host>: <host>')
        expect(redactLocalDetails('not-janes-mbp and janes-mbp-2')).to.equal('not-janes-mbp and janes-mbp-2')
      })

      it('uses the new names when the machine\'s or user\'s name changes', function () {
        onMachine({hostname: 'janes-mbp', username: 'jane.doe'})
        expect(redactLocalDetails('janes-mbp sams-pc /srv/jane.doe /srv/sam.roe')).to.equal('<host> sams-pc /srv/<user> /srv/sam.roe')
        sinon.restore()
        onMachine({hostname: 'sams-pc', username: 'sam.roe'})
        expect(redactLocalDetails('janes-mbp sams-pc /srv/jane.doe /srv/sam.roe')).to.equal('janes-mbp <host> /srv/jane.doe /srv/<user>')
      })

      it('matches the hostname literally, not as a pattern', function () {
        onMachine({hostname: 'jane+pc'})
        expect(redactLocalDetails('ping jane+pc failed, janeepc')).to.equal('ping <host> failed, janeepc')
      })

      it('replaces the logon server and the domain, including in a fully qualified name', function () {
        onMachine({env: {LOGONSERVER: String.raw`\\DC01`, USERDNSDOMAIN: 'CORP.EXAMPLE.COM', USERDOMAIN: ' CORP '}, platform: 'win32'})
        expect(redactLocalDetails('DC01 CORP corp.example.com')).to.equal('<host> <domain> <domain>')
        expect(redactLocalDetails('dc01.corp.example.com')).to.equal('<host>.<domain>')
      })

      it('leaves an email address whole for the PII scrubber', function () {
        onMachine({env: {USERDNSDOMAIN: 'contoso.com', USERDOMAIN: 'CONTOSO'}, hostname: 'jane-pc'})
        expect(redactLocalDetails('denied for jane.doe@contoso.com and ops@jane-pc.corp')).to.equal('denied for jane.doe@contoso.com and ops@jane-pc.corp')
      })

      it('replaces the machine and the user after @ when no email domain follows', function () {
        onMachine({env: {USERDOMAIN: 'CONTOSO'}, hostname: 'jane-pc', username: 'tester'})
        expect(redactLocalDetails('tester@jane-pc: Permission denied (publickey)')).to.equal('<user>@<host>: Permission denied (publickey)')
        expect(redactLocalDetails('ssh://tester@CONTOSO/x git@jane-pc:repo.git')).to.equal('ssh://<user>@<domain>/x git@<host>:repo.git')
        expect(redactLocalDetails('tester@example tester')).to.equal('tester@example tester')
      })

      it('leaves a one-label name alone inside a dotted name', function () {
        onMachine({env: {USERDOMAIN: 'heroku'}})
        expect(redactLocalDetails('heroku build failed: cannot reach api.heroku.com')).to.equal('<domain> build failed: cannot reach api.heroku.com')
      })

      it('leaves names too short or too generic to identify anyone', function () {
        onMachine({env: {COMPUTERNAME: 'PC', USERDOMAIN: 'WORKGROUP'}, hostname: 'localhost'})
        expect(redactLocalDetails('PC WORKGROUP localhost')).to.equal('PC WORKGROUP localhost')
        sinon.restore()
        onMachine({env: {USERDOMAIN: 'ab'}, hostname: 'abc'})
        expect(redactLocalDetails('ab abc')).to.equal('ab <host>')
      })
    })

    describe('this user', function () {
      it('replaces the username as a path segment, in any directory', function () {
        onMachine({env: {USERNAME: 'jane.doe'}, platform: 'win32', username: 'jane.doe'})
        expect(redactLocalDetails(String.raw`D:\work\jane.doe\repo\x.js`)).to.equal(String.raw`D:\work\<user>\repo\x.js`)
        expect(redactLocalDetails(String.raw`CORP\JANE.DOE`)).to.equal(String.raw`CORP\<user>`)
        expect(redactLocalDetails('/srv/jane.doe')).to.equal('/srv/<user>')
      })

      it('ends the segment at a quote, a colon or a bracket', function () {
        onMachine({username: 'jane.doe'})
        expect(redactLocalDetails('\'/srv/jane.doe\' /srv/jane.doe:1:2 (/srv/jane.doe)')).to.equal('\'/srv/<user>\' /srv/<user>:1:2 (/srv/<user>)')
      })

      it('falls back to USER and USERNAME when the user cannot be read', function () {
        onMachine({env: {USER: 'jane.doe'}})
        const userInfo = os.userInfo as sinon.SinonStub
        userInfo.throws(new Error('ENOENT'))
        expect(redactLocalDetails('/srv/jane.doe/x')).to.equal('/srv/<user>/x')
        sinon.restore()
        onMachine({env: {USERNAME: 'sam.roe'}, platform: 'win32'})
        const windowsUserInfo = os.userInfo as sinon.SinonStub
        windowsUserInfo.throws(new Error('ENOENT'))
        expect(redactLocalDetails(String.raw`D:\sam.roe\x`)).to.equal(String.raw`D:\<user>\x`)
      })

      it('leaves the username alone outside paths', function () {
        onMachine({username: 'deploy'})
        expect(redactLocalDetails('deploy failed: /srv/deployments/x')).to.equal('deploy failed: /srv/deployments/x')
      })

      it('leaves short and generic account names alone', function () {
        onMachine({username: 'jo'})
        expect(redactLocalDetails('/srv/jo/x')).to.equal('/srv/jo/x')
        sinon.restore()
        onMachine({username: 'node'})
        expect(redactLocalDetails('spawn /usr/local/bin/node ENOENT')).to.equal('spawn /usr/local/bin/node ENOENT')
        sinon.restore()
        onMachine({username: 'joe'})
        expect(redactLocalDetails('/srv/joe/x')).to.equal('/srv/<user>/x')
      })

      it('matches the username case-sensitively outside Windows', function () {
        onMachine({platform: 'linux', username: 'jane.doe'})
        expect(redactLocalDetails('/srv/JANE.DOE/x /srv/jane.doe/x')).to.equal('/srv/JANE.DOE/x /srv/<user>/x')
      })
    })

    it('still redacts when the home, hostname or user cannot be read', function () {
      onMachine({env: {COMPUTERNAME: 'JANE-PC'}})
      const stubs = [os.homedir, os.hostname, os.userInfo] as sinon.SinonStub[]
      for (const stub of stubs) stub.throws(new Error('ENOENT'))
      expect(redactLocalDetails('/Users/jane/x on JANE-PC')).to.equal('~/x on <host>')
    })
  })

  describe('scrubErrorText', function () {
    it('redacts local details', function () {
      onMachine({env: {COMPUTERNAME: 'JANE-PC'}, platform: 'win32'})
      expect(scrubErrorText(String.raw`EPERM on JANE-PC: C:\Users\jane doe\x`)).to.equal(String.raw`EPERM on <host>: ~\x`)
    })

    it('scrubs an email address before the domain is replaced', function () {
      onMachine({env: {USERDNSDOMAIN: 'contoso.com', USERDOMAIN: 'CONTOSO'}, platform: 'win32'})
      expect(scrubErrorText('denied for jane.doe@contoso.com in CONTOSO')).to.equal('denied for [SCRUBBED] in <domain>')
    })

    it('redacts local details in text over 64 KB', function () {
      onMachine({homedir: '/srv/people/jane'})
      const result = scrubErrorText(`/srv/people/jane/x ${'a'.repeat(70_000)}`)
      expect(result.startsWith('~/x ')).to.equal(true)
      expect(result.endsWith(' [truncated]')).to.equal(true)
    })

    it('keeps text when redaction shortens a long text a lot', function () {
      onMachine({homedir: '/srv/people/jane'})
      const result = scrubErrorText(`${'/srv/people/jane/x '.repeat(5000)}${'a'.repeat(100_000)}`)
      expect(result).to.not.include('jane')
      expect(result.length).to.be.greaterThan(60_000)
      expect(result.startsWith('~/x ~/x ')).to.equal(true)
    })

    it('keeps most of 64 KB when redaction shortens a long text a little', function () {
      onMachine({homedir: String.raw`C:\Users\Jane Doe`, platform: 'win32'})
      const frame = String.raw`    at f (C:\Users\Jane Doe\AppData\Roaming\npm\node_modules\x\index.js:1:2)` + '\n'
      const result = scrubErrorText(frame.repeat(3000))
      expect(result).to.not.match(/jane|doe/i)
      expect(result.length).to.be.greaterThan((64 * 1024 * 7) / 8)
      expect(result.endsWith(' [truncated]')).to.equal(true)
    })

    it('replaces a credential at the cut in text full of the machine\'s name', function () {
      onMachine({hostname: 'abc'})
      const token = `HRKU-${'x'.repeat(10_000)}`
      for (const before of [60_000, 64 * 1024, 70_000, 80_000]) {
        const text = `${'abc '.repeat(before / 4)}Authorization: Bearer ${token} ${'b'.repeat(100_000)}`
        const result = scrubErrorText(text)
        expect(result).to.not.include('xxxx')
        expect(result).to.not.match(/\babc\b/)
        expect(result.length).to.be.at.most((64 * 1024) + ' [truncated]'.length)
      }
    })

    it('reports its replacements to js-blanket, so scrubText counts them and places its cut with them', function () {
      onMachine({homedir: '/srv/people/jane', hostname: 'abc'})
      const scrubber = new Scrubber({patterns: [LOCAL_DETAILS_RULE]})
      expect(scrubber.scrubText('open /srv/people/jane/x on abc')).to.deep.equal({count: 2, scrubbed: true, text: 'open ~/x on <host>'})
    })

    it('replaces only paths with LOCAL_PATHS_RULE, not the machine\'s, domain\'s or user\'s name', function () {
      onMachine({
        env: {USERDOMAIN: 'CONTOSO'}, homedir: '/srv/people/jane', hostname: 'production', username: 'jane.doe',
      })
      const scrubber = new Scrubber({patterns: [LOCAL_PATHS_RULE]})
      expect(scrubber.scrubText('open /srv/people/jane/x on production in CONTOSO, /srv/jane.doe').text)
        .to.equal('open ~/x on production in CONTOSO, /srv/jane.doe')
    })

    it('scrubs a code in a URL query, not a code in prose', function () {
      expect(scrubErrorText('GET https://example.com/callback?state=1&code=abc123def failed with code=E_NOTFOUND'))
        .to.equal('GET https://example.com/callback?state=1&code=[SCRUBBED] failed with code=E_NOTFOUND')
    })

    it('gives the same text when it scrubs its own output', function () {
      for (const text of ['a@b.co '.repeat(20_000), `${'a'.repeat((64 * 1024) - 1)}\u{1F600}${'b'.repeat(100)}`]) {
        const once = scrubErrorText(text)
        expect(scrubErrorText(once)).to.equal(once)
      }
    })

    it('does not cut a character in two at 64 KB', function () {
      const result = scrubErrorText(`${'a'.repeat((64 * 1024) - 1)}\u{1F600}${'b'.repeat(100)}`)
      expect(result).to.equal(`${'a'.repeat((64 * 1024) - 1)} [truncated]`)
    })

    it('does not mark text that fits once scrubbed', function () {
      onMachine({homedir: '/srv/people/jane'})
      const result = scrubErrorText('/srv/people/jane/x '.repeat(4000))
      expect(result).to.equal('~/x '.repeat(4000))
    })
  })
})
