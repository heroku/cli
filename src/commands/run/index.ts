import {Command, flags} from '@heroku-cli/command'
import {DynoSizeCompletion, ProcessTypeCompletion} from '@heroku-cli/command/lib/completions.js'
import * as color from '@heroku/heroku-cli-util/color'
import {accountExtensions, dynoExtensions} from '@heroku/sdk/extensions/platform'
import {ux} from '@oclif/core/ux'
import debugFactory from 'debug'

import {warnDelinquency} from '../../lib/delinquency.js'
import Dyno from '../../lib/run/dyno.js'
import {
  buildCommand, revertSortedArgs, shouldPrependLauncher,
} from '../../lib/run/helpers.js'
import {createSDK} from '../../lib/sdk.js'

const debug = debugFactory('heroku:run')

export default class Run extends Command {
  static description = 'run a one-off process inside a heroku dyno\nShows a notification if the dyno takes more than 20 seconds to start.\nHeroku automatically prepends \'launcher\' to the command on CNB apps (use --no-launcher to disable).'
  static examples = [
    color.command('heroku run bash'),
    color.command('heroku run -s standard-2x -- myscript.sh -a arg1 -s arg2'),
  ]
  static flags = {
    app: flags.app({description: 'parent app used by review apps', required: true}),
    env: flags.string({char: 'e', description: "environment variables to set (use ';' to split multiple vars)"}),
    'exit-code': flags.boolean({char: 'x', description: 'passthrough the exit code of the remote command'}),
    listen: flags.boolean({description: 'listen on a local port', hidden: true}),
    'no-launcher': flags.boolean({
      default: false,
      description: 'don\'t prepend \'launcher\' before a command',
    }),
    'no-notify': flags.boolean({description: 'disables notification when dyno is up (alternatively use HEROKU_NOTIFICATIONS=0)'}),
    'no-tty': flags.boolean({description: 'force the command to not run in a tty'}),
    remote: flags.remote(),
    size: flags.string({char: 's', completion: DynoSizeCompletion, description: 'dyno size'}),
    type: flags.string({completion: ProcessTypeCompletion, description: 'process type'}),
  }
  // This is to allow for variable length arguments
  static strict = false

  async run() {
    const {argv, flags} = await this.parse(Run)
    const command = revertSortedArgs(process.argv, argv as string[])
    const sdk = createSDK(this.heroku, {extensions: [dynoExtensions, accountExtensions]})
    // With --exit-code, Dyno needs the stack as well, so look it up once for both. If the lookup
    // fails, leave it unset: the launcher check and Dyno then look it up themselves, as before.
    const stack = flags['exit-code']
      ? await sdk.platform.app.info(flags.app).then(app => app.stack?.name, (error: unknown): undefined => {
        debug('stack lookup failed: %O', error)
      })
      : undefined
    const prependLauncher = await shouldPrependLauncher(this.heroku, flags.app, flags['no-launcher'], stack)
    const builtCommand = buildCommand(command, prependLauncher)
    const opts = {
      app: flags.app,
      attach: true,
      command: builtCommand,
      env: flags.env,
      'exit-code': flags['exit-code'],
      heroku: this.heroku,
      listen: flags.listen,
      'no-tty': flags['no-tty'],
      notify: !flags['no-notify'],
      sdk,
      size: flags.size,
      stack,
      type: flags.type,
    }

    if (!opts.command) {
      throw new Error('Usage: heroku run COMMAND\n\nExample: heroku run bash')
    }

    const {delinquency} = await sdk.platform.account.getWithDelinquency()
    warnDelinquency(this, 'account', delinquency)
    const dyno = new Dyno(opts)
    try {
      await dyno.start()
      debug('done running')
    } catch (error: unknown) {
      debug(error)
      const err = error as {exitCode?: number; message?: string}
      if (err.exitCode) {
        ux.error(err.message || String(error), {exit: err.exitCode})
      } else {
        throw error
      }
    }
  }
}
