import type {ErrorEvent, EventHint, StackFrame} from '@sentry/node'

import {defaultStackParser} from '@sentry/node'
import {expect} from 'chai'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import sinon from 'sinon'

import {buildSentryOptions, type FrameDirectories} from '../../../src/lib/analytics-telemetry/sentry-client.js'
import {CLI_ROOT, getDataDir, setDataDir} from '../../../src/lib/analytics-telemetry/telemetry-config.js'
import {cliFramePath, frameRoots} from '../../../src/lib/analytics-telemetry/telemetry-scrubbing.js'
import {onMachine, saveMachine} from '../../helpers/fake-machine.js'

// Token-shaped fixtures are assembled from fragments so secret scanners do not
// flag this file. None of them is a real credential.
const FAKE_JWT_SIGNATURE = 'q'.repeat(30)
const FAKE_JWT = [`eyJ${'a'.repeat(20)}`, `eyJ${'b'.repeat(20)}`, FAKE_JWT_SIGNATURE].join('.')
const FAKE_BEARER = ['abc123', 'def456', 'ghi789'].join('')
const FAKE_PG_PASSWORD = ['hunter', '2', 'password'].join('')
const FAKE_QUERY_TOKEN = ['query', 'secret', 'value'].join('')

function scrub(event: Partial<ErrorEvent>, hint: EventHint = {}, directories?: FrameDirectories): ErrorEvent {
  const {beforeSend} = buildSentryOptions(undefined, directories)
  const result = beforeSend!(event as ErrorEvent, hint) as ErrorEvent
  return result
}

/** Frames as the SDK's parser makes them from V8 stack lines (`at ...`). */
function parsedFrames(...lines: string[]): StackFrame[] {
  return defaultStackParser(['Error: boom', ...lines.map(line => `    at ${line}`)].join('\n'))
}

function errorEvent(message: string, extra: Partial<ErrorEvent> = {}): ErrorEvent {
  return {
    exception: {values: [{type: 'Error', value: message}]},
    message,
    ...extra,
  } as ErrorEvent
}

describe('sentry options', function () {
  it('disables breadcrumb collection', function () {
    expect(buildSentryOptions().maxBreadcrumbs).to.equal(0)
  })

  it('keeps OpenTelemetry setup skipped because the CLI has its own provider', function () {
    expect(buildSentryOptions().skipOpenTelemetrySetup).to.equal(true)
  })

  it('does not collect the hostname', function () {
    expect(buildSentryOptions().includeServerName).to.equal(false)
  })

  describe('beforeSend scrubbing', function () {
    let restoreMachine: () => void

    beforeEach(function () {
      restoreMachine = saveMachine()
      onMachine()
    })

    afterEach(function () {
      restoreMachine()
    })

    it('redacts a ?token= query parameter in a URL', function () {
      const message = `HTTP Error 500 for GET https://api.heroku.com/apps/x?token=${FAKE_QUERY_TOKEN}&other=1`
      const event = scrub(errorEvent(message))
      expect(JSON.stringify(event)).to.not.include(FAKE_QUERY_TOKEN)
      expect(event.message).to.include('?token=[SCRUBBED]')
      expect(event.exception!.values![0].value).to.include('?token=[SCRUBBED]')
    })

    it('redacts a password in a connection string', function () {
      const message = `connect failed: postgres://admin:${FAKE_PG_PASSWORD}@ec2-1-2-3-4.compute-1.amazonaws.com:5432/db`
      const event = scrub(errorEvent(message))
      expect(JSON.stringify(event)).to.not.include(FAKE_PG_PASSWORD)
      expect(event.message).to.include('ec2-1-2-3-4.compute-1.amazonaws.com')
    })

    it('redacts an Authorization: Bearer credential in free text', function () {
      const event = scrub(errorEvent(`request failed with Authorization: Bearer ${FAKE_BEARER}`))
      expect(JSON.stringify(event)).to.not.include(FAKE_BEARER)
    })

    it('redacts a JWT in an exception value', function () {
      const event = scrub(errorEvent(`bad session ${FAKE_JWT}`))
      expect(JSON.stringify(event)).to.not.include(FAKE_JWT)
      expect(JSON.stringify(event)).to.not.include(FAKE_JWT_SIGNATURE)
    })

    it('redacts values under sensitive field names', function () {
      const event = scrub(errorEvent('x', {request: {headers: {authorization: `Bearer ${FAKE_BEARER}`}}}))
      expect(JSON.stringify(event)).to.not.include(FAKE_BEARER)
    })

    it('redacts an email address', function () {
      const event = scrub(errorEvent('no access for jane.doe@example.com'))
      expect(JSON.stringify(event)).to.not.include('jane.doe@example.com')
    })

    it('does not blank a 10-digit timestamp', function () {
      const event = scrub(errorEvent('token expired at 1700000000 and again 1700000000123'))
      expect(event.message).to.include('1700000000')
    })

    it('keeps the command, plugin and version tags and the release', function () {
      const event = scrub(errorEvent('x', {
        release: '11.15.0',
        tags: {command: 'apps:info', plugin: '@heroku-cli/plugin-apps', version: '11.15.0'},
      }))
      expect(event.tags).to.deep.equal({command: 'apps:info', plugin: '@heroku-cli/plugin-apps', version: '11.15.0'})
      expect(event.release).to.equal('11.15.0')
    })

    it('removes the hostname the SDK adds as server_name', function () {
      const event = scrub(errorEvent('x', {server_name: 'janes-laptop.local'}))
      expect(event).to.not.have.property('server_name')
      expect(JSON.stringify(event)).to.not.include('janes-laptop')
    })

    it('makes the CLI\'s frames relative to its install root, and replaces the home directory in messages', function () {
      const event = scrub({
        exception: {
          values: [{
            stacktrace: {frames: parsedFrames('run (file:///Users/jane/.local/share/heroku/client/lib/run.js:1:2)')},
            type: 'Error',
            value: 'EACCES: permission denied, open \'/home/jane/.netrc\'',
          }],
        },
        message: String.raw`open C:\Users\jane\_netrc failed`,
      } as Partial<ErrorEvent>, {}, {cliRoot: '/Users/jane/.local/share/heroku/client'})
      const frame = event.exception!.values![0].stacktrace!.frames![0]
      expect(frame).to.deep.include({filename: 'lib/run.js', in_app: true, module: 'run'})
      expect(event.exception!.values![0].value).to.equal('EACCES: permission denied, open \'~/.netrc\'')
      expect(event.message).to.equal(String.raw`open ~\_netrc failed`)
      expect(JSON.stringify(event)).to.not.include('jane')
    })

    it('replaces the home directory and the machine\'s name in every string of the event', function () {
      sinon.restore()
      onMachine({homedir: '/Users/jane', hostname: 'janes-laptop'})
      const event = scrub(errorEvent('boom', {
        contexts: {app: {cwd: '/Users/jane/apps/x'}},
        extra: {config: '/home/jane/.netrc', machine: 'janes-laptop'},
        tags: {dir: '/Users/jane/x'},
      }))
      expect(event.extra).to.deep.equal({config: '~/.netrc', machine: '<host>'})
      expect(event.tags).to.deep.equal({dir: '~/x'})
      expect(event.contexts).to.deep.equal({app: {cwd: '~/apps/x'}})
    })

    it('keeps the environment, release and tags on a machine named like them, and still replaces paths and credentials in them', function () {
      sinon.restore()
      onMachine({env: {COMPUTERNAME: 'production', USERDOMAIN: 'dev'}, homedir: '/Users/jane', hostname: 'production'})
      const event = scrub(errorEvent('boom on production', {
        environment: 'production',
        extra: {machine: 'production'},
        release: 'dev',
        tags: {dir: '/Users/jane/x', env: 'production', token: FAKE_BEARER},
      }))
      expect(event.environment).to.equal('production')
      expect(event.release).to.equal('dev')
      expect(event.tags).to.deep.equal({dir: '~/x', env: 'production', token: '[SCRUBBED]'})
      expect(event.extra).to.deep.equal({machine: '<host>'})
      expect(event.message).to.equal('boom on <host>')
    })

    it('replaces values under the credential field names the CLI scrubbed before js-blanket 1.7.0', function () {
      const names = ['apikey', 'accesstoken', 'clientsecret', 'database_url', 'logplexUrl', 'connection_string', 'x-addon-sso', 'www-sso-session']
      const event = scrub(errorEvent('boom', {extra: Object.fromEntries(names.map(name => [name, 'opaque-credential']))}))
      expect(event.extra).to.deep.equal(Object.fromEntries(names.map(name => [name, '[SCRUBBED]'])))
    })

    // TODO: unskip once a js-blanket release includes heroku/js-blanket#96, which reads run-together
    // names as their spaced forms (`setcookie` as `set_cookie`), and bump @heroku/js-blanket to it.
    it.skip('replaces values under run-together credential field names', function () {
      const names = ['setcookie', 'sessioncookie', 'refreshtokens', 'clientsecrets', 'proxyauthorization', 'passwordhash']
      const event = scrub(errorEvent('boom', {extra: Object.fromEntries(names.map(name => [name, 'opaque-credential']))}))
      expect(event.extra).to.deep.equal(Object.fromEntries(names.map(name => [name, '[SCRUBBED]'])))
    })

    it('replaces values by their key\'s words, not by substrings', function () {
      const event = scrub(errorEvent('boom', {
        extra: {
          bearer: FAKE_BEARER, DB_PASS: FAKE_PG_PASSWORD, dbPass: FAKE_PG_PASSWORD, mfa_code: '123456', tokens_used: 42,
        },
      }))
      expect(event.extra).to.deep.equal({
        bearer: '[SCRUBBED]', DB_PASS: '[SCRUBBED]', dbPass: '[SCRUBBED]', mfa_code: '[SCRUBBED]', tokens_used: 42,
      })
    })

    it('replaces a Windows profile with a space in its name and other Windows paths', function () {
      const event = scrub({
        exception: {
          values: [{
            stacktrace: {frames: parsedFrames(String.raw`C:\Users\jane doe\AppData\Local\heroku\client\lib\run.js:1:2`)},
            type: 'Error',
            value: String.raw`ENOENT: no such file or directory, open '\\fileserver\home\jane\_netrc'`,
          }],
        },
        message: String.raw`open \\wsl$\Ubuntu\home\jane\.netrc failed`,
      } as Partial<ErrorEvent>, {}, {cliRoot: String.raw`C:\Users\jane doe\AppData\Local\heroku\client`})
      const frame = event.exception!.values![0].stacktrace!.frames![0]
      expect(frame.filename).to.equal('lib/run.js')
      // On Windows the SDK names the module `run`. Elsewhere it uses the
      // whole path, backslashes included, so the module is dropped.
      expect(frame.module ?? '').to.not.match(/[/\\]/)
      expect(event.exception!.values![0].value).to.equal(String.raw`ENOENT: no such file or directory, open '<unc>'`)
      expect(event.message).to.equal(String.raw`open ~\.netrc failed`)
      expect(JSON.stringify(event)).to.not.match(/jane|fileserver/)
    })

    // Every frame here comes from the SDK's own stack parser, so an SDK
    // upgrade that changes how it writes frame paths fails these tests instead
    // of quietly turning the CLI's frames into <external>.
    describe('stack frames', function () {
      const DATA = '/Users/jane/.local/share/heroku'
      const ROOT = `${DATA}/client/11.15.0`

      function scrubFrames(frames: StackFrame[], cliRoot = ROOT, dataDir: null | string = DATA): StackFrame[] {
        const event = scrub({
          exception: {values: [{stacktrace: {frames}, type: 'Error', value: 'boom'}]},
        } as Partial<ErrorEvent>, {}, {cliRoot, dataDir: dataDir ?? undefined})
        return event.exception!.values![0].stacktrace!.frames!
      }

      // Source lines are added after parsing, by the SDK's context lines
      // integration, which reads the file. Its parser doesn't set abs_path.
      function withSource(frame: StackFrame): StackFrame {
        return {
          ...frame,
          abs_path: frame.filename,
          context_line: 'const vault = "/Users/jane/vault"',
          post_context: ['b'],
          pre_context: ['a'],
          vars: {vault: '/Users/jane/vault'},
        }
      }

      it('keeps the CLI\'s frames from a real stack', function () {
        const frames = scrubFrames(defaultStackParser(new Error('boom').stack!), CLI_ROOT)
        const files = frames.map(frame => frame.filename)
        expect(files).to.include('test/unit/analytics-telemetry/sentry-scrubbing.unit.test.ts')
        expect(files.some(file => file?.startsWith('node_modules/mocha/')), 'mocha frames kept, relative').to.be.true
        expect(JSON.stringify(frames)).to.not.include(CLI_ROOT.replaceAll('\\', '/'))
      })

      it('uses the CLI\'s real install root by default', function () {
        const event = scrub({
          exception: {values: [{stacktrace: {frames: defaultStackParser(new Error('boom').stack!)}, type: 'Error', value: 'boom'}]},
        } as Partial<ErrorEvent>)
        const files = event.exception!.values![0].stacktrace!.frames!.map(frame => frame.filename)
        expect(files).to.include('test/unit/analytics-telemetry/sentry-scrubbing.unit.test.ts')
      })

      it('marks the CLI\'s own code as in-app and its dependencies as not', function () {
        const [dependency, own] = scrubFrames(parsedFrames(
          `Run.run (file://${ROOT}/dist/commands/apps/info.js:1:2)`,
          `Config.runCommand (file://${ROOT}/node_modules/@oclif/core/lib/config/config.js:3:4)`,
        ))
        expect(own).to.deep.include({filename: 'dist/commands/apps/info.js', in_app: true})
        expect(dependency).to.deep.include({
          filename: 'node_modules/@oclif/core/lib/config/config.js', in_app: false, module: '@oclif.core.lib.config:config',
        })
      })

      it('recognizes the CLI\'s frames in a stack the CLI already scrubbed', function () {
        sinon.restore()
        onMachine({homedir: '/Users/jane'})
        const [frame] = scrubFrames(parsedFrames('x (file://~/.local/share/heroku/client/11.15.0/dist/x.js:1:2)'))
        expect(frame).to.deep.include({filename: 'dist/x.js', in_app: true})
      })

      it('recognizes them on Windows: file URLs, backslashes, a scrubbed stack and any case', function () {
        sinon.restore()
        onMachine({homedir: String.raw`C:\Users\jane`, platform: 'win32'})
        const frames = scrubFrames(parsedFrames(
          'Run.run (file:///C:/Users/jane/AppData/Local/heroku/client/11.15.0/dist/a.js:1:2)',
          String.raw`C:\Users\jane\AppData\Local\heroku\client\11.15.0\dist\b.js:3:4`,
          // file:///C:/Users/jane/... as the CLI scrubbed it.
          'file:///~/AppData/Local/heroku/client/11.15.0/dist/c.js:5:6',
          'file:///c:/users/JANE/appdata/local/heroku/client/11.15.0/dist/d.js:7:8',
          'file:///D:/work/jane-plugin/lib/e.js:9:10',
        ), String.raw`C:\Users\jane\AppData\Local\heroku\client\11.15.0`)
        // The SDK lists frames oldest first.
        expect(frames.map(frame => frame.filename)).to.deep.equal(['<external>', 'dist/d.js', 'dist/c.js', 'dist/b.js', 'dist/a.js'])
        expect(JSON.stringify(frames)).to.not.include('jane')
      })

      it('replaces a frame outside the CLI and drops its path, module and source lines', function () {
        const [parsed] = parsedFrames('MyCommand.run (file:///Users/jane/code/my-plugin/lib/x.js:3:5)')
        expect(scrubFrames([withSource(parsed)])).to.deep.equal([{
          colno: 5, filename: '<external>', function: 'MyCommand.run', in_app: false, lineno: 3,
        }])
      })

      it('makes abs_path relative too, when the frame has one', function () {
        const [parsed] = parsedFrames(`Run.run (file://${ROOT}/dist/commands/apps/info.js:1:2)`)
        const [frame] = scrubFrames([{...parsed, abs_path: parsed.filename}])
        expect(frame).to.deep.include({abs_path: 'dist/commands/apps/info.js', filename: 'dist/commands/apps/info.js'})
      })

      it('keeps the package path of a plugin the user installed and drops its source lines', function () {
        const [parsed] = parsedFrames('Run.run (file:///Users/jane/.local/share/heroku/node_modules/@heroku-cli/plugin-x/lib/run.js:1:2)')
        const [frame] = scrubFrames([withSource(parsed)])
        expect(frame).to.deep.equal({
          abs_path: 'node_modules/@heroku-cli/plugin-x/lib/run.js',
          colno: 2,
          filename: 'node_modules/@heroku-cli/plugin-x/lib/run.js',
          function: 'Run.run',
          in_app: false,
          lineno: 1,
          module: '@heroku-cli.plugin-x.lib:run',
        })
      })

      it('keeps the source lines of the CLI\'s own frames, with home directories replaced', function () {
        const [parsed] = parsedFrames(`Run.run (file://${ROOT}/dist/commands/apps/info.js:1:2)`)
        const [frame] = scrubFrames([withSource(parsed)])
        expect(frame).to.deep.include({
          context_line: 'const vault = "~/vault"', post_context: ['b'], pre_context: ['a'], vars: {vault: '~/vault'},
        })
      })

      it('keeps the dependencies of an installed plugin, and finds it in a stack the CLI already scrubbed', function () {
        sinon.restore()
        onMachine({homedir: '/Users/jane'})
        const frames = scrubFrames(parsedFrames(
          `x (file://${DATA}/node_modules/@heroku-cli/plugin-x/node_modules/dep/x.js:1:2)`,
          'y (file://~/.local/share/heroku/node_modules/@heroku-cli/plugin-x/lib/y.js:3:4)',
        ))
        expect(frames.map(frame => frame.filename)).to.deep.equal([
          'node_modules/@heroku-cli/plugin-x/lib/y.js', 'node_modules/@heroku-cli/plugin-x/node_modules/dep/x.js',
        ])
      })

      it('replaces a frame in a linked plugin\'s dependencies and drops its package name and source lines', function () {
        const frames = scrubFrames([
          ...parsedFrames('x (file:///Users/jane/code/acme/node_modules/acme-internal-lib/lib/x.js:1:2)'),
          ...parsedFrames('y (/Users/jane/code/acme/node_modules/a/node_modules/acme-b/y.js:3:4)'),
        ].map(frame => withSource(frame)))
        expect(frames.map(frame => frame.filename)).to.deep.equal(['<external>', '<external>'])
        expect(JSON.stringify(frames)).to.not.match(/acme|vault|jane/)
      })

      it('replaces a frame in a directory that only starts like the data directory', function () {
        const [frame] = scrubFrames(parsedFrames(`x (file://${DATA}-old/node_modules/plugin-x/x.js:1:2)`))
        expect(frame.filename).to.equal('<external>')
      })

      it('treats an installed plugin\'s frame as external when the data directory is unknown', function () {
        const [frame] = scrubFrames(parsedFrames(`x (file://${DATA}/node_modules/plugin-x/x.js:1:2)`), ROOT, null)
        expect(frame.filename).to.equal('<external>')
      })

      it('uses the data directory the worker was given by default', function () {
        setDataDir(DATA)
        try {
          // On Windows, setDataDir puts DATA on the working directory's drive.
          const plugin = pathToFileURL(path.join(getDataDir()!, 'node_modules/plugin-x/x.js')).href
          const event = scrub({
            exception: {values: [{stacktrace: {frames: parsedFrames(`x (${plugin}:1:2)`)}, type: 'Error', value: 'boom'}]},
          } as Partial<ErrorEvent>, {}, {cliRoot: ROOT})
          expect(event.exception!.values![0].stacktrace!.frames![0].filename).to.equal('node_modules/plugin-x/x.js')
        } finally {
          setDataDir(undefined)
        }
      })

      it('keeps the package path of an installed plugin on Windows', function () {
        sinon.restore()
        onMachine({homedir: String.raw`C:\Users\jane`, platform: 'win32'})
        const frames = scrubFrames(parsedFrames(
          String.raw`C:\Users\jane\AppData\Local\heroku\node_modules\@heroku-cli\plugin-x\lib\run.js:1:2`,
          'file:///C:/Users/jane/AppData/Local/heroku/node_modules/@heroku-cli/plugin-x/lib/x.js:3:4',
        ), String.raw`C:\Users\jane\AppData\Local\heroku\client\11.15.0`, String.raw`C:\Users\jane\AppData\Local\heroku`)
        expect(frames.map(frame => frame.filename)).to.deep.equal([
          'node_modules/@heroku-cli/plugin-x/lib/x.js', 'node_modules/@heroku-cli/plugin-x/lib/run.js',
        ])
        expect(JSON.stringify(frames)).to.not.include('jane')
      })

      it('replaces a frame whose path climbs out of the root or a package', function () {
        const frames = scrubFrames(parsedFrames(
          `x (file://${ROOT}/../../../jane-secret/x.js:1:2)`,
          'y (file:///Users/jane/node_modules/../secret/y.js:3:4)',
        ))
        expect(frames.map(frame => frame.filename)).to.deep.equal(['<external>', '<external>'])
      })

      it('matches a root given with a trailing slash', function () {
        const [frame] = scrubFrames(parsedFrames(`x (file://${ROOT}/dist/x.js:1:2)`), `${ROOT}/`)
        expect(frame.filename).to.equal('dist/x.js')
      })

      it('matches no frame when the root is empty or the filesystem root', function () {
        for (const root of ['', '/']) {
          const [frame] = scrubFrames(parsedFrames('x (file:///Users/jane/x.js:1:2)'), root)
          expect(frame.filename, `root ${JSON.stringify(root)}`).to.equal('<external>')
        }
      })

      it('takes file URLs given to it directly, not only parsed paths', function () {
        expect(cliFramePath('file:///C:/h/dist/a.js', frameRoots(String.raw`C:\h`))).to.deep.equal({kind: 'cli', path: 'dist/a.js'})
        expect(cliFramePath(`file://${ROOT}/dist/a.js`, frameRoots(ROOT))).to.deep.equal({kind: 'cli', path: 'dist/a.js'})
      })

      it('replaces a frame whose path only starts like the root', function () {
        const [frame] = scrubFrames(parsedFrames(`x (file://${ROOT}-old/dist/x.js:1:2)`))
        expect(frame.filename).to.equal('<external>')
      })

      it('leaves Node\'s own frames and frames with no path as they are', function () {
        const lines = ['process.processTicksAndRejections (node:internal/process/task_queues:105:5)', 'new Promise (<anonymous>)']
        // The SDK leaves lineno and colno as undefined keys on a frame with no position.
        const fields = (frames: StackFrame[]) => frames.map(({filename, function: fn, in_app: inApp, module}) => ({
          filename, fn, inApp, module,
        }))
        expect(fields(scrubFrames(parsedFrames(...lines)))).to.deep.equal(fields(parsedFrames(...lines)))
      })
    })

    it('scrubs an email address in the domain the user belongs to', function () {
      sinon.restore()
      onMachine({env: {USERDOMAIN: 'CONTOSO'}, platform: 'win32'})
      const event = scrub(errorEvent('Permission denied for jane.doe@contoso.com'))
      expect(JSON.stringify(event)).to.not.include('jane.doe')
    })

    it('tags an API failure with its status code and API error code', function () {
      const error = Object.assign(new Error('Couldn\'t find that app.'), {body: {id: 'not_found'}, http: {statusCode: 404}})
      const event = scrub(errorEvent('x', {tags: {command: 'apps:info'}}), {originalException: error})
      expect(event.tags).to.deep.equal({api_error_id: 'not_found', command: 'apps:info', status_code: 404})
    })

    it('takes the status code from statusCode when there is no http object', function () {
      const event = scrub(errorEvent('x'), {originalException: Object.assign(new Error('x'), {statusCode: 503})})
      expect(event.tags).to.deep.equal({status_code: 503})
    })

    it('adds no tags for an error without an HTTP status or API error code', function () {
      expect(scrub(errorEvent('x'), {originalException: new Error('x')})).to.not.have.property('tags')
      expect(scrub(errorEvent('x'), {originalException: 'a string'})).to.not.have.property('tags')
    })

    it('keeps the exception type and a non-sensitive message intact', function () {
      const event = scrub(errorEvent('Something ordinary went wrong'))
      expect(event.exception!.values![0].type).to.equal('Error')
      expect(event.message).to.equal('Something ordinary went wrong')
    })
  })
})
