import {runCommand} from '@heroku-cli/test-utils'
import ansis from 'ansis'
import {expect} from 'chai'
import * as sinon from 'sinon'

import Cmd from '../../../../src/commands/accounts/remove.js'
import AccountsModule from '../../../../src/lib/accounts/accounts.js'

describe('accounts:remove', function () {
  let currentStub: sinon.SinonStub
  let listStub: sinon.SinonStub
  let removeStub: sinon.SinonStub

  beforeEach(function () {
    currentStub = sinon.stub(AccountsModule, 'current')
    listStub = sinon.stub(AccountsModule, 'list')
    removeStub = sinon.stub(AccountsModule, 'remove')
  })

  afterEach(function () {
    sinon.restore()
  })

  it('calls the remove function with the account name when the account exists and it is not the current account', async function () {
    currentStub.resolves('test-account')
    listStub.resolves([{name: 'test-account', username: 'user1'}, {name: 'test-account-2', username: 'user2'}])
    removeStub.resolves()
    await runCommand(Cmd, ['test-account-2'])
    expect(removeStub.calledWith('test-account-2')).to.be.true
  })

  it('removes the alias when given the account email', async function () {
    currentStub.resolves('test-account')
    listStub.resolves([{name: 'test-account', username: 'user1'}, {name: 'test-account-2', username: 'user2@example.com'}])
    removeStub.resolves()
    await runCommand(Cmd, ['user2@example.com'])
    expect(removeStub.calledOnceWithExactly('test-account-2')).to.be.true
  })

  it('shows the error when the alias was added for another API host', async function () {
    currentStub.resolves('test-account')
    listStub.resolves([{name: 'test-account', username: 'user1'}, {name: 'staging', username: 'user2'}])
    removeStub.rejects(new Error('staging was added for api.staging.herokudev.com, but the CLI is using api.heroku.com. Point the CLI at api.staging.herokudev.com, then run this again.'))
    const {error} = await runCommand(Cmd, ['staging'])
    expect(error?.message).to.equal('staging was added for api.staging.herokudev.com, but the CLI is using api.heroku.com. Point the CLI at api.staging.herokudev.com, then run this again.')
  })

  it('should return an error if the selected account name is not included in the account list', async function () {
    currentStub.resolves('test-account')
    listStub.resolves([{name: 'test-account', username: 'user1'}, {name: 'test-account-2', username: 'user2'}])
    const {error} = await runCommand(Cmd, ['test-account-3'])
    expect(error?.message).to.contain('test-account-3 doesn\'t exist in your accounts cache.')
  })

  it('should return an error if the selected account name is the current account', async function () {
    currentStub.resolves('test-account')
    listStub.resolves([{name: 'test-account', username: 'user1'}, {name: 'test-account-2', username: 'user2'}])
    const {error} = await runCommand(Cmd, ['test-account'])
    expect(ansis.strip(error?.message ?? '')).to.equal('test-account is the current account. To log out, run  $ heroku logout .')
    expect(removeStub.called).to.be.false
  })

  it('should return an error if the current account is given by its email', async function () {
    currentStub.resolves('test-account')
    listStub.resolves([{name: 'test-account', username: 'user1@example.com'}, {name: 'test-account-2', username: 'user2@example.com'}])
    const {error} = await runCommand(Cmd, ['user1@example.com'])
    expect(ansis.strip(error?.message ?? '')).to.equal('user1@example.com is the current account. To log out, run  $ heroku logout .')
    expect(removeStub.called).to.be.false
  })

  it('should return an error for another alias with the current account\'s email', async function () {
    currentStub.resolves('work')
    listStub.resolves([{name: 'work', username: 'user1@example.com'}, {name: 'work-2', username: 'user1@example.com'}])
    const {error} = await runCommand(Cmd, ['work-2'])
    expect(ansis.strip(error?.message ?? '')).to.equal('work-2 is the current account. To log out, run  $ heroku logout .')
    expect(removeStub.called).to.be.false
  })

  it('removes the account when no account is logged in', async function () {
    currentStub.resolves(null)
    listStub.resolves([{name: 'test-account', username: 'user1@example.com'}])
    removeStub.resolves()
    await runCommand(Cmd, ['test-account'])
    expect(removeStub.calledOnceWithExactly('test-account')).to.be.true
  })
})
