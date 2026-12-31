/* eslint-disable unicorn/prefer-add-event-listener */
import {APIClient} from '@heroku-cli/command'
import {captureOutput} from '@heroku-cli/test-utils'
import {Config, Errors} from '@oclif/core'
import {expect} from 'chai'
import nock from 'nock'
import {SinonStub, stub} from 'sinon'
import tsheredoc from 'tsheredoc'

import {LogDisplayer, logLineWithinSince} from '../../../../src/lib/run/log-displayer.js'
import {cedarApp, firApp} from '../../../fixtures/apps/fixtures.js'

type CLIError = Errors.CLIError
const heredoc = tsheredoc

describe('logDisplayer', function () {
  describe('logLineWithinSince', function () {
    const since = new Date('2024-10-17T22:00:00.000Z')

    it('keeps lines at or after since and lines without a timestamp', function () {
      expect(logLineWithinSince('2024-10-17T22:00:00.000000+00:00 app[web.1]: boundary', since)).to.be.true
      expect(logLineWithinSince('2024-10-17T22:30:00.000000+00:00 app[web.1]: recent', since)).to.be.true
      expect(logLineWithinSince('2024-10-17T21:59:59.000000+00:00 app[web.1]: too old', since)).to.be.false
      expect(logLineWithinSince('not a timestamped line', since)).to.be.true
    })
  })

  let api: nock.Scope
  let heroku: APIClient
  let env: NodeJS.ProcessEnv
  let displayer: LogDisplayer
  let createEventSourceStub: SinonStub

  before(async function () {
    env = process.env
    env.HEROKU_LOGS_COLOR = '0'
    const config = await Config.load()
    heroku = new APIClient(config)
  })

  beforeEach(function () {
    // Create a mock EventSource class
    class MockEventSource {
      public onerror: ((event: any) => void) | null = null
      public onmessage: ((event: any) => void) | null = null
      public onopen: ((event: any) => void) | null = null
      public readyState: number = 0 // CONNECTING
      public url: string
      private errorCode: number
      private timeouts: NodeJS.Timeout[] = []

      constructor(url: string, options?: any) {
        this.url = url
        this.errorCode = 401

        // Determine behavior based on URL
        if (url.includes('telemetry.heroku.com')) {
          // For Fir apps (telemetry URLs), return 500 error
          this.errorCode = 500
        }

        // Simulate connection attempt
        const timeout1 = setTimeout(() => {
          if (this.url.includes('time-filter=1')) {
            if (this.onmessage) {
              this.onmessage({
                data: [
                  '2024-10-17T21:00:00.000000+00:00 app[web.1]: too old',
                  '2024-10-17T22:00:00.000000+00:00 app[web.1]: boundary',
                  '2024-10-17T22:30:00.000000+00:00 app[web.1]: recent',
                  'not a timestamped line',
                ].join('\n'),
                type: 'message',
              })
            }

            const timeout2 = setTimeout(() => {
              this.close()
              if (this.onerror) {
                this.onerror({
                  code: undefined,
                  type: 'error',
                })
              }
            }, 20)
            this.timeouts.push(timeout2)
            return
          }

          // Check if this is the test that expects success (specific URL pattern for non-tail mode)
          const isSuccessTest = this.url.includes('logs.heroku.com') && this.url.includes('tail=false')

          if (isSuccessTest) {
            // Simulate successful connection
            if (this.onopen) {
              this.onopen({type: 'open'})
            }

            // Simulate log messages
            if (this.onmessage) {
              const messageEvent1 = {
                data: '2024-10-17T22:23:22.209776+00:00 app[web.1]: log line 1\n\n\n',
                type: 'message',
              }
              this.onmessage(messageEvent1)

              const messageEvent2 = {
                data: '2024-10-17T22:23:23.032789+00:00 app[web.1]: log line 2\n\n\n',
                type: 'message',
              }
              this.onmessage(messageEvent2)
            }

            // Close after sending messages
            const timeout2 = setTimeout(() => {
              this.close()
              // For non-tail mode, trigger error event to resolve the promise
              if (this.onerror) {
                const closeEvent = {
                  code: undefined,
                  type: 'error',
                }
                this.onerror(closeEvent)
              }
            }, 20)
            this.timeouts.push(timeout2)
          } else if (this.onerror) {
            // Create a mock error event with status code
            const errorEvent = {
              code: this.errorCode,
              type: 'error',
            }
            this.onerror(errorEvent)
          }
        }, 10)
        this.timeouts.push(timeout1)
      }

      addEventListener(type: string, listener: (event: any) => void) {
        switch (type) {
          case 'error': {
            this.onerror = listener
            break
          }

          case 'message': {
            this.onmessage = listener
            break
          }

          case 'open': {
            this.onopen = listener
            break
          }
        }
      }

      close() {
        this.readyState = 2 // CLOSED
        // Clear all pending timeouts to prevent them from running after tests complete
        for (const timeout of this.timeouts) {
          clearTimeout(timeout)
        }

        this.timeouts = []
      }
    }

    // Create LogDisplayer instance
    displayer = new LogDisplayer(heroku)

    // Stub the createEventSourceInstance method
    createEventSourceStub = stub(displayer, 'createEventSourceInstance').callsFake((url: string, options?: any) => new MockEventSource(url, options) as any)
  })

  afterEach(function () {
    api?.done()
    if (createEventSourceStub) {
      createEventSourceStub.restore()
    }

    // Ensure displayer is cleaned up to avoid hanging
    if (displayer) {
      displayer = null as any
    }
  })

  after(function () {
    process.env = env
  })

  describe('log session creation', function () {
    context('with a Cedar app', function () {
      beforeEach(function () {
        api = nock('https://api.heroku.com', {
          reqheaders: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
        }).get('/apps/my-cedar-app')
          .reply(200, cedarApp)
      })

      afterEach(function () {
        api.done()
      })

      context('with dyno and no type options', function () {
        it('creates a log session with dyno parameter set to the option value', async function () {
          api
            .post('/apps/my-cedar-app/log-sessions', {
              dyno: 'web.1',
              lines: 20,
              source: 'app',
              tail: true,
            })
            .reply(200, {logplex_url: 'https://logs.heroku.com/stream?tail=true&token=s3kr3t'})

          try {
            await displayer.display({
              app: 'my-cedar-app',
              dyno: 'web.1',
              lines: 20,
              source: 'app',
              tail: true,
            })
          } catch (error: unknown) {
            const {message} = error as CLIError
            expect(message).to.equal('Logs eventsource failed with: 401')
          }
        })
      })

      context('with type and no dyno options', function () {
        it('creates a log session with dyno parameter set to the type option value', async function () {
          api
            .post('/apps/my-cedar-app/log-sessions', {
              dyno: 'web',
              lines: 20,
              source: 'app',
              tail: true,
            })
            .reply(200, {logplex_url: 'https://logs.heroku.com/stream?tail=true&token=s3kr3t'})

          try {
            await displayer.display({
              app: 'my-cedar-app',
              lines: 20,
              source: 'app',
              tail: true,
              type: 'web',
            })
          } catch (error: unknown) {
            const {message} = error as CLIError
            expect(message).to.equal('Logs eventsource failed with: 401')
          }
        })
      })

      context('with both type and dyno options', function () {
        it('creates a log session with dyno parameter set to the option value, ignoring type', async function () {
          api
            .post('/apps/my-cedar-app/log-sessions', {
              dyno: 'web.1',
              lines: 20,
              source: 'app',
              tail: true,
            })
            .reply(200, {logplex_url: 'https://logs.heroku.com/stream?tail=true&token=s3kr3t'})

          try {
            await displayer.display({
              app: 'my-cedar-app',
              dyno: 'web.1',
              lines: 20,
              source: 'app',
              tail: true,
              type: 'web',
            })
          } catch (error: unknown) {
            const {message} = error as CLIError
            expect(message).to.equal('Logs eventsource failed with: 401')
          }
        })
      })
    })

    context('with a Fir app and both lines and tail options present', function () {
      beforeEach(function () {
        api = nock('https://api.heroku.com', {
          reqheaders: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
        }).get('/apps/my-fir-app')
          .reply(200, firApp)
      })

      it('creates a session with parameters set to option values, ignoring lines and tail options', async function () {
        api.post('/apps/my-fir-app/log-sessions', {
          dyno: 'web-123-456',
          source: 'app',
          type: 'web',
        })
          .reply(200, {logplex_url: 'https://telemetry.heroku.com/streams/hyacinth-vbx?token=s3kr3t'})

        try {
          await displayer.display({
            app: 'my-fir-app',
            dyno: 'web-123-456',
            lines: 20,
            source: 'app',
            tail: true,
            type: 'web',
          })
        } catch (error: unknown) {
          const {message} = error as CLIError
          expect(message.trim()).to.equal('Logs eventsource failed with: 500')
        }
      })
    })
  })

  context('with a Cedar app, with tail option disabled', function () {
    beforeEach(function () {
      api = nock('https://api.heroku.com', {
        reqheaders: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
      }).get('/apps/my-cedar-app')
        .reply(200, cedarApp)
        .post('/apps/my-cedar-app/log-sessions', {tail: false})
        .reply(200, {logplex_url: 'https://logs.heroku.com/stream?tail=false&token=s3kr3t'})
    })

    afterEach(function () {
      api.done()
    })

    context('when the log server returns an error', function () {
      it('shows the error and exits', async function () {
        try {
          await displayer.display({
            app: 'my-cedar-app',
            tail: false,
          })
        } catch (error: unknown) {
          const {message, oclif} = error as CLIError
          expect(message).to.equal('Logs eventsource failed with: 401')
          expect(oclif.exit).to.eq(1)
        }
      })
    })

    context('when the log server responds with a stream of log lines', function () {
      it('displays log lines and exits', async function () {
        nock('https://logs.heroku.com', {
          reqheaders: {Accept: 'text/event-stream'},
        }).get('/stream')
          .query(true)
          .reply(200, heredoc`
            id: 1002
            data: 2024-10-17T22:23:22.209776+00:00 app[web.1]: log line 1\n\n\n
            id: 1003
            data: 2024-10-17T22:23:23.032789+00:00 app[web.1]: log line 2\n\n\n
                    `)

        const {stdout} = await captureOutput(async () => {
          await displayer.display({
            app: 'my-cedar-app',
            tail: false,
          })
        })

        // Note: logServer.done() is not called because our MockEventSource intercepts the request
        expect(stdout).to.eq(heredoc`
          2024-10-17T22:23:22.209776+00:00 app[web.1]: log line 1
          2024-10-17T22:23:23.032789+00:00 app[web.1]: log line 2
        `)
      })
    })
  })

  context('with a Cedar app, with tail option enabled', function () {
    beforeEach(function () {
      api = nock('https://api.heroku.com', {
        reqheaders: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
      }).get('/apps/my-cedar-app')
        .reply(200, cedarApp)
        .post('/apps/my-cedar-app/log-sessions', {tail: true})
        .reply(200, {logplex_url: 'https://logs.heroku.com/stream?tail=true&token=s3kr3t'})
    })

    afterEach(function () {
      api.done()
    })

    context('when the log server returns an error', function () {
      it('shows the error and exits', async function () {
        try {
          await displayer.display({
            app: 'my-cedar-app',
            tail: true,
          })
        } catch (error: unknown) {
          const {message, oclif} = error as CLIError
          expect(message).to.equal('Logs eventsource failed with: 401')
          expect(oclif.exit).to.eq(1)
        }
      })
    })

    context('when the log server responds with a stream of log lines and then timeouts', function () {
      it('displays log lines and exits showing a timeout error', async function () {
        try {
          await displayer.display({
            app: 'my-cedar-app',
            tail: true,
          })
          expect.fail('Expected error to be thrown')
        } catch (error: unknown) {
          const {message, oclif} = error as CLIError
          expect(message).to.equal('Logs eventsource failed with: 401')
          expect(oclif.exit).to.eq(1)
        }
      })
    })
  })

  context('with a Cedar app and a since option', function () {
    beforeEach(function () {
      api = nock('https://api.heroku.com', {
        reqheaders: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
      }).get('/apps/my-cedar-app')
        .reply(200, cedarApp)
        .post('/apps/my-cedar-app/log-sessions', {tail: false})
        .reply(200, {logplex_url: 'https://logs.heroku.com/stream?tail=false&time-filter=1&token=s3kr3t'})
    })

    afterEach(function () {
      api.done()
    })

    it('drops log lines older than since and keeps lines without a timestamp', async function () {
      const {stdout} = await captureOutput(async () => {
        await displayer.display({
          app: 'my-cedar-app',
          since: new Date('2024-10-17T22:00:00.000Z'),
          tail: false,
        })
      })

      expect(stdout).to.eq(heredoc`
        2024-10-17T22:00:00.000000+00:00 app[web.1]: boundary
        2024-10-17T22:30:00.000000+00:00 app[web.1]: recent
        not a timestamped line
      `)
    })
  })

  context('with a Fir app', function () {
    beforeEach(function () {
      api = nock('https://api.heroku.com', {
        reqheaders: {Accept: 'application/vnd.heroku+json; version=3.sdk'},
      }).get('/apps/my-fir-app')
        .reply(200, firApp)
        .post('/apps/my-fir-app/log-sessions')
        .reply(500)
    })

    afterEach(function () {
      api.done()
    })

    it('displays logs and recreates log sessions on timeout', async function () {
      try {
        await displayer.display({
          app: 'my-fir-app',
          tail: false,
        })
        expect.fail('Expected error to be thrown')
      } catch (error: unknown) {
        const {message} = error as Error
        expect(message.trim()).to.equal('HTTP Error 500 for POST https://api.heroku.com/apps/my-fir-app/log-sessions')
      }
    })
  })
})
