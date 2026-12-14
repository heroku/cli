import os from 'node:os'
import sinon from 'sinon'

const IDENTITY_ENV = ['COMPUTERNAME', 'LOGONSERVER', 'USER', 'USERDNSDOMAIN', 'USERDOMAIN', 'USERNAME'] as const

export interface Machine {
  env?: Partial<Record<typeof IDENTITY_ENV[number], string>>
  homedir?: string
  hostname?: string
  platform?: NodeJS.Platform
  username?: string
}

/**
 * Save the platform and identity variables that onMachine changes, and return
 * a function that restores them and the os stubs. Call it in beforeEach and
 * the result in afterEach.
 */
export function saveMachine(): () => void {
  const {platform} = process
  const env = Object.fromEntries(IDENTITY_ENV.map(name => [name, process.env[name]]))
  return () => {
    sinon.restore()
    Object.defineProperty(process, 'platform', {value: platform})
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

/**
 * Make the code under test see the given home directory, hostname, username,
 * platform and identity variables. The defaults share nothing with typical
 * fixtures (`jane`, `C:\Users\...`), so a test sees only the rule it is about
 * and the result doesn't depend on the machine running the tests.
 */
export function onMachine({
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
