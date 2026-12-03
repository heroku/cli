import {runCommand} from '@heroku-cli/test-utils'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Cmd from '../../../../src/commands/accounts/current.js'
import AccountsModule from '../../../../src/lib/accounts/accounts.js'

describe('accounts:current', function () {
  let currentStub: sinon.SinonStub
  let originalHost: string | undefined

  beforeEach(function () {
    originalHost = process.env.HEROKU_HOST
    delete process.env.HEROKU_HOST
    currentStub = sinon.stub(AccountsModule, 'current')
  })

  afterEach(function () {
    if (originalHost === undefined) {
      delete process.env.HEROKU_HOST
    } else {
      process.env.HEROKU_HOST = originalHost
    }

    sinon.restore()
  })

  it('should print the name of the current account if an account is found', async function () {
    currentStub.resolves('test-account')
    const {stdout} = await runCommand(Cmd, [])
    expect(ansis.strip(stdout)).to.contain('Current account is test-account')
  })

  it('names the API host when the CLI is not using production', async function () {
    process.env.HEROKU_HOST = 'staging.herokudev.com'
    currentStub.resolves('staging-account')
    const {stdout} = await runCommand(Cmd, [])
    expect(ansis.strip(stdout)).to.contain('Current account on api.staging.herokudev.com is staging-account')
  })

  it('should print an error message if no account is found', async function () {
    currentStub.resolves(null)
    const {error} = await runCommand(Cmd, [])
    expect(ansis.strip(error?.message ?? '')).to.equal(`You haven't set an account.\n
      Run heroku accounts:add <account-name> to add an account to your cache or heroku accounts:set <account-name> to set the current account.`)
  })
})
