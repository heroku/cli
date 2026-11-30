import {runCommand} from '@heroku-cli/test-utils'
import {hux} from '@heroku/heroku-cli-util'
import {HerokuSDK} from '@heroku/sdk'
import {expect} from 'chai'
import * as sinon from 'sinon'

import TransferCommand from '../../../../src/commands/pipelines/transfer.js'
import {unwrap} from '../../../helpers/utils/unwrap.js'

type FakePlatform = {
  account: {infoByUser: sinon.SinonStub}
  pipeline: {info: sinon.SinonStub; resolve: sinon.SinonStub}
  pipelineCoupling: {listApps: sinon.SinonStub}
  pipelineTransfer: {create: sinon.SinonStub}
  team: {info: sinon.SinonStub}
}

function buildFakePlatform(): FakePlatform {
  return {
    account: {infoByUser: sinon.stub()},
    pipeline: {info: sinon.stub(), resolve: sinon.stub()},
    pipelineCoupling: {listApps: sinon.stub()},
    pipelineTransfer: {create: sinon.stub()},
    team: {info: sinon.stub()},
  }
}

describe('pipelines:transfer', function () {
  const pipeline = {
    id: 'd214bea8-aaa0-4f98-91ba-e781cb26d50f',
    name: 'test-pipeline',
  }

  const team = {
    id: 'caee7555-c3ba-4959-a393-a0ae93bb958f',
    name: 'foo-team',
  }

  const account = {
    email: 'user@example.com',
    id: 'bcf91aa0-9465-4ad8-a38f-983cd177780f',
  }

  const coupling = {
    app: {
      id: '579a2433-7afd-421c-8b87-1b89b5cfbf10',
    },
    stage: 'development',
  }

  const app = {
    id: coupling.app.id,
    name: 'my-app',
    pipelineCoupling: coupling,
  }

  const transfer = {id: 'transfer-id'}
  let fakePlatform: FakePlatform
  let platformGetter: sinon.SinonStub

  beforeEach(function () {
    fakePlatform = buildFakePlatform()
    platformGetter = sinon.stub().returns(fakePlatform)
    sinon.stub(HerokuSDK.prototype, 'platform').get(platformGetter)
    fakePlatform.pipeline.info.resolves(pipeline)
    fakePlatform.pipeline.resolve.resolves(pipeline)
    fakePlatform.pipelineCoupling.listApps.resolves([app])
    fakePlatform.team.info.resolves(team)
    fakePlatform.account.infoByUser.resolves(account)
    fakePlatform.pipelineTransfer.create.resolves(transfer)
  })

  afterEach(function () {
    sinon.restore()
  })

  it('transfers to a team', async function () {
    const {error, result, stderr} = await runCommand(TransferCommand, [`--pipeline=${pipeline.id}`, `--confirm=${pipeline.name}`, team.name])

    expect(error).to.be.undefined
    expect(result).to.equal(transfer)
    expect(fakePlatform.pipeline.info.calledOnceWithExactly(pipeline.id)).to.be.true
    expect(fakePlatform.pipeline.resolve.called).to.be.false
    expect(fakePlatform.team.info.calledOnceWithExactly(team.name)).to.be.true
    expect(fakePlatform.account.infoByUser.called).to.be.false
    expect(fakePlatform.pipelineCoupling.listApps.calledOnceWithExactly(pipeline.id)).to.be.true
    expect(fakePlatform.pipelineTransfer.create.calledOnceWithExactly({
      new_owner: {id: team.id, type: 'team'},
      pipeline: {id: pipeline.id},
    })).to.be.true
    expect(platformGetter.calledOnce).to.be.true
    expect(stderr).to.include(`Transferring ${pipeline.name} pipeline to the ${team.name} team... done`)
  })

  it('transfers to an account', async function () {
    fakePlatform.team.info.rejects(new Error('Team not found'))
    const {error, result, stderr} = await runCommand(TransferCommand, [`--pipeline=${pipeline.id}`, `--confirm=${pipeline.name}`, account.email])

    expect(error).to.be.undefined
    expect(result).to.equal(transfer)
    expect(fakePlatform.team.info.calledOnceWithExactly(account.email)).to.be.true
    expect(fakePlatform.account.infoByUser.calledOnceWithExactly(account.email)).to.be.true
    expect(fakePlatform.team.info.calledBefore(fakePlatform.account.infoByUser)).to.be.true
    expect(fakePlatform.pipelineTransfer.create.calledOnceWithExactly({
      new_owner: {id: account.id, type: 'user'},
      pipeline: {id: pipeline.id},
    })).to.be.true
    expect(stderr).to.include(`Transferring ${pipeline.name} pipeline to the ${account.email} account... done`)
  })

  it('does not pass confirm flag', async function () {
    const promptStub = sinon.stub(hux, 'prompt').resolves(pipeline.name)
    fakePlatform.team.info.rejects(new Error('Team not found'))
    const {error, result, stderr, stdout} = await runCommand(TransferCommand, [`--pipeline=${pipeline.id}`, account.email])

    expect(error).to.be.undefined
    expect(result).to.equal(transfer)
    expect(stdout).to.include(`=== ${pipeline.name}`)
    expect(stdout).to.include(app.name)
    expect(unwrap(stderr)).to.include(`This will transfer ${pipeline.name} and all of the listed apps to the ${account.email} account`)
    expect(unwrap(stderr)).to.include(`to proceed, type ${pipeline.name} or re-run this command with --confirm ${pipeline.name}`)
    expect(stderr).to.include(`Transferring ${pipeline.name} pipeline to the ${account.email} account... done`)
    expect(promptStub.calledOnceWithExactly('', {})).to.be.true
    expect(fakePlatform.pipelineTransfer.create.calledOnce).to.be.true
    expect(platformGetter.calledOnce).to.be.true
  })

  it('resolves a pipeline name with the caller-owned platform', async function () {
    const {error, result} = await runCommand(TransferCommand, ['-p', pipeline.name, '-c', pipeline.name, team.name])

    expect(error).to.be.undefined
    expect(result).to.equal(transfer)
    expect(fakePlatform.pipeline.resolve.calledOnceWithExactly(pipeline.name, {
      clientOptions: {defaultAccept: 'application/vnd.heroku+json; version=3.pipelines'},
    })).to.be.true
    expect(fakePlatform.pipeline.info.called).to.be.false
    expect(platformGetter.calledOnce).to.be.true
  })

  it('renders the current team owner with the caller-owned platform', async function () {
    sinon.stub(hux, 'prompt').resolves(pipeline.name)
    fakePlatform.pipeline.info.resolves({...pipeline, owner: {id: team.id, type: 'team'}})
    const {error, result, stdout} = await runCommand(TransferCommand, ['-p', pipeline.id, team.name])

    expect(error).to.be.undefined
    expect(result).to.equal(transfer)
    expect(fakePlatform.team.info.secondCall.calledWithExactly(team.id)).to.be.true
    expect(stdout).to.include(`owner: ${team.name} (team)`)
    expect(platformGetter.calledOnce).to.be.true
  })

  for (const teamError of [
    Object.assign(new Error('Unauthorized'), {statusCode: 401}),
    new Error('Network failure'),
    Object.assign(new Error('Aborted'), {name: 'AbortError'}),
  ]) {
    it(`falls back to an account after team error: ${teamError.message}`, async function () {
      fakePlatform.team.info.rejects(teamError)
      const {error, result} = await runCommand(TransferCommand, ['-p', pipeline.id, '-c', pipeline.name, account.email])

      expect(error).to.be.undefined
      expect(result).to.equal(transfer)
      expect(fakePlatform.team.info.calledOnceWithExactly(account.email)).to.be.true
      expect(fakePlatform.account.infoByUser.calledOnceWithExactly(account.email)).to.be.true
      expect(fakePlatform.team.info.calledBefore(fakePlatform.account.infoByUser)).to.be.true
      expect(fakePlatform.pipelineTransfer.create.firstCall.args).to.deep.equal([{
        new_owner: {id: account.id, type: 'user'},
        pipeline: {id: pipeline.id},
      }])
    })
  }

  for (const useConfirmFlag of [true, false]) {
    it(`does not transfer after a mismatched ${useConfirmFlag ? 'confirm flag' : 'prompt'}`, async function () {
      const promptStub = sinon.stub(hux, 'prompt').resolves('wrong-pipeline')
      const args = ['-p', pipeline.id, team.name]
      if (useConfirmFlag) args.push('--confirm=wrong-pipeline')
      const {error, result, stderr} = await runCommand(TransferCommand, args)

      expect(error).to.be.undefined
      expect(result).to.be.undefined
      expect(unwrap(stderr)).to.include(`Confirmation did not match ${pipeline.name}. Aborted.`)
      expect(promptStub.callCount).to.equal(useConfirmFlag ? 0 : 1)
      expect(fakePlatform.pipelineTransfer.create.called).to.be.false
      expect(stderr).not.to.include('Transferring')
    })
  }

  it('preserves the generic error when team and account lookups both fail', async function () {
    fakePlatform.team.info.rejects(new Error('Team lookup failed'))
    fakePlatform.account.infoByUser.rejects(new Error('Account lookup failed'))
    const {error, result} = await runCommand(TransferCommand, ['-p', pipeline.id, '-c', pipeline.name, account.email])

    expect(error?.message).to.equal(`Cannot find a team or account for "${account.email}"`)
    expect(result).to.be.undefined
    expect(fakePlatform.team.info.calledOnceWithExactly(account.email)).to.be.true
    expect(fakePlatform.account.infoByUser.calledOnceWithExactly(account.email)).to.be.true
    expect(fakePlatform.team.info.calledBefore(fakePlatform.account.infoByUser)).to.be.true
    expect(fakePlatform.pipelineCoupling.listApps.called).to.be.false
    expect(fakePlatform.pipelineTransfer.create.called).to.be.false
  })

  it('preserves a transfer failure', async function () {
    const transferError = new Error('Transfer failed')
    fakePlatform.pipelineTransfer.create.rejects(transferError)
    const {error, result} = await runCommand(TransferCommand, ['-p', pipeline.id, '-c', pipeline.name, team.name])

    expect(error).to.equal(transferError)
    expect(result).to.be.undefined
    expect(fakePlatform.pipelineTransfer.create.calledOnce).to.be.true
  })
})
