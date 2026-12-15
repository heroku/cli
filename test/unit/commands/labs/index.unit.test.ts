import {runCommand} from '@heroku-cli/test-utils'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import LabsIndex from '../../../../src/commands/labs/index.js'

type FakePlatform = {
  experimentalFeature: {list: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    experimentalFeature: {list: sinon.stub()},
  }
}

describe('labs', function () {
  let fakePlatform: FakePlatform

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    sinon.stub(HerokuSDK.prototype, 'platform').get(() => fakePlatform)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('shows labs features without flag', async function () {
    fakePlatform.experimentalFeature.list.resolves({
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures: [
        {description: 'a user lab feature', enabled: true, name: 'lab feature a'},
        {description: 'a user lab feature', enabled: false, name: 'lab feature b'},
      ],
    })

    const {stderr, stdout} = await runCommand(LabsIndex, [])

    expect(stdout).to.contain('=== User Features gandalf@heroku.com\n\n[+] lab feature a  a user lab feature\n[ ] lab feature b  a user lab feature\n')
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.list.calledOnceWithExactly({appIdentity: undefined, includeDelinquency: true, raw: undefined})).to.equal(true)
  })

  it('shows labs features with flag', async function () {
    fakePlatform.experimentalFeature.list.resolves({
      appFeatures: [
        {description: 'an app lab feature', enabled: true, name: 'lab feature c'},
      ],
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures: [
        {description: 'a user lab feature', enabled: true, name: 'lab feature a'},
        {description: 'a user lab feature', enabled: false, name: 'lab feature b'},
      ],
    })

    const {stderr, stdout} = await runCommand(LabsIndex, ['-a', 'myapp'])
    expect(stdout).to.equal(`=== User Features gandalf@heroku.com

[+] lab feature a  a user lab feature
[ ] lab feature b  a user lab feature

=== App Features ⬢ myapp

[+] lab feature c  an app lab feature
`)
    expect(stdout).to.contain('=== User Features gandalf@heroku.com')
    expect(stdout).to.contain('[+] lab feature a  a user lab feature')
    expect(stdout).to.contain('[ ] lab feature b  a user lab feature')
    expect(stdout).to.contain('=== App Features')
    expect(stdout).to.contain('myapp')
    expect(stdout).to.contain('[+] lab feature c  an app lab feature')
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.list.calledOnceWithExactly({appIdentity: 'myapp', includeDelinquency: true, raw: undefined})).to.equal(true)
  })

  it('shows labs features with json flag', async function () {
    fakePlatform.experimentalFeature.list.resolves({
      appFeatures: [
        {description: 'an app lab feature', enabled: true, name: 'lab feature c'},
      ],
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures: [
        {description: 'a user lab feature', enabled: true, name: 'lab feature a'},
        {description: 'a user lab feature', enabled: false, name: 'lab feature b'},
      ],
    })

    const {stderr, stdout} = await runCommand(LabsIndex, ['-a', 'myapp', '--json'])

    expect(stdout).to.equal(`{
  "app": [
    {
      "description": "an app lab feature",
      "enabled": true,
      "name": "lab feature c"
    }
  ],
  "user": [
    {
      "description": "a user lab feature",
      "enabled": true,
      "name": "lab feature a"
    },
    {
      "description": "a user lab feature",
      "enabled": false,
      "name": "lab feature b"
    }
  ]
}
`)
    expect(stderr).to.be.empty
    expect(fakePlatform.experimentalFeature.list.calledOnceWithExactly({appIdentity: 'myapp', includeDelinquency: true, raw: true})).to.equal(true)
  })

  it('renders features in the order returned by the SDK in human output', async function () {
    fakePlatform.experimentalFeature.list.resolves({
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures: [
        {description: 'last feature', enabled: true, name: 'zeta'},
        {description: 'first feature', enabled: false, name: 'alpha'},
      ],
    })

    const {stderr, stdout} = await runCommand(LabsIndex, [])

    expect(stdout).to.equal('=== User Features gandalf@heroku.com\n\n[+] zeta   last feature\n[ ] alpha  first feature\n')
    expect(stderr).to.be.empty
  })

  it('keeps general features and api order in json output', async function () {
    const userFeatures = [
      {
        description: 'zeta feature', enabled: true, name: 'zeta', state: 'beta',
      },
      {
        description: 'a general feature', enabled: false, name: 'general one', state: 'general',
      },
      {
        description: 'alpha feature', enabled: false, name: 'alpha', state: 'beta',
      },
    ]
    const appFeatures = [
      {
        description: 'app zeta feature', enabled: true, name: 'app zeta', state: 'beta',
      },
      {
        description: 'app general feature', enabled: false, name: 'app general', state: 'general',
      },
      {
        description: 'app alpha feature', enabled: false, name: 'app alpha', state: 'beta',
      },
    ]
    fakePlatform.experimentalFeature.list.resolves({
      appFeatures,
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures,
    })

    const {stderr, stdout} = await runCommand(LabsIndex, ['-a', 'myapp', '--json'])

    expect(stdout).to.equal(`${JSON.stringify({app: appFeatures, user: userFeatures}, null, 2)}\n`)
    expect(Object.keys(JSON.parse(stdout))).to.deep.equal(['app', 'user'])
    expect(stderr).to.be.empty
  })

  it('emits app null in json output when no app is given', async function () {
    fakePlatform.experimentalFeature.list.resolves({
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures: [
        {
          description: 'a user lab feature', enabled: true, name: 'lab feature a', state: 'beta',
        },
      ],
    })

    const {stderr, stdout} = await runCommand(LabsIndex, ['--json'])

    expect(stdout.startsWith('{\n  "app": null,')).to.equal(true)
    expect(stderr).to.be.empty
  })

  it('warns on stderr when the account is delinquent', async function () {
    const suspensionTime = new Date(Date.now() + (7 * 24 * 60 * 60 * 1000))
    fakePlatform.experimentalFeature.list.resolves({
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: {scheduled_deletion_time: null, scheduled_suspension_time: suspensionTime.toISOString()},
      userFeatures: [
        {
          description: 'a user lab feature', enabled: true, name: 'lab feature a', state: 'beta',
        },
      ],
    })

    const {stderr, stdout} = await runCommand(LabsIndex, [])

    expect(stdout).to.contain('=== User Features gandalf@heroku.com')
    expect(stderr).to.contain('This account is delinquent with payment and we\'ll suspend it on')
    expect(stderr).to.contain(suspensionTime.toUTCString())
  })

  it('succeeds without a delinquency warning when the delinquency lookup soft-fails', async function () {
    // The SDK soft-fails a delinquency read error to null; the CLI must render output with no warning.
    fakePlatform.experimentalFeature.list.resolves({
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures: [
        {
          description: 'a user lab feature', enabled: true, name: 'lab feature a', state: 'beta',
        },
      ],
    })

    const {error, stderr, stdout} = await runCommand(LabsIndex, [])

    expect(error).to.be.undefined
    expect(stdout).to.equal('=== User Features gandalf@heroku.com\n\n[+] lab feature a  a user lab feature\n')
    expect(stderr).to.be.empty
  })

  it('prints the app header with no rows when the app has no features', async function () {
    fakePlatform.experimentalFeature.list.resolves({
      appFeatures: [],
      currentUser: {email: 'gandalf@heroku.com'},
      delinquency: null,
      userFeatures: [
        {
          description: 'a user lab feature', enabled: true, name: 'lab feature a', state: 'beta',
        },
      ],
    })

    const {stderr, stdout} = await runCommand(LabsIndex, ['-a', 'myapp'])

    expect(stdout).to.equal('=== User Features gandalf@heroku.com\n\n[+] lab feature a  a user lab feature\n\n=== App Features ⬢ myapp\n\n')
    expect(stderr).to.be.empty
  })
})
