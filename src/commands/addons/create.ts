import {Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import * as color from '@heroku/heroku-cli-util/color'
import {Args} from '@oclif/core'
import tsheredoc from 'tsheredoc'

import createAddon from '../../lib/addons/create-addon.js'
import notify from '../../lib/notify.js'

const heredoc = tsheredoc

export default class Create extends Command {
  static args = {
    'service:plan': Args.string({description: 'unique identifier or unique name of the add-on service plan', required: true}),
  }
  static description = heredoc`
    Create a new add-on resource.

    In order to add additional config items, please place them at the end of the command after a double-dash (--).
  `
  static enableJsonFlag = true
  static examples = [
    heredoc(`
      # Create an add-on resource:
      ${color.command('heroku addons:create heroku-redis --app my-app')}
    `),
    heredoc(`
      # Create an add-on resource with additional config items:
      ${color.command('heroku addons:create heroku-postgresql:standard-0 --app my-app -- --fork DATABASE')}
    `),
  ]
  static flags = {
    app: flags.app({required: true}),
    as: flags.string({description: 'name for the initial add-on attachment'}),
    confirm: flags.string({description: 'overwrite existing config vars or existing add-on attachments'}),
    name: flags.string({description: 'name for the add-on resource'}),
    remote: flags.remote(),
    wait: flags.boolean({description: 'watch add-on creation status and exit when complete'}),
  }
  static hiddenAliases = ['addons:add']
  public static notifier: (subtitle: string, message: string, success?: boolean) => void = notify
  static strict = false

  public async run(): Promise<Heroku.AddOn> {
    let parsed
    try {
      parsed = await this.parse(Create)
    } catch (error) {
      // Arbitrary config flags are no longer accepted inline; they must follow a `--`.
      // Rewrite oclif's bare "Nonexistent flag" error into a hint that points at the `--` form.
      if (error instanceof Error && /^Nonexistent flags?:/.test(error.message)) {
        error.message += heredoc(`

          To pass config vars to the add-on, place them after a double-dash (--). For example:
          ${color.command('heroku addons:create heroku-postgresql:standard-0 --app my-app -- --fork DATABASE')}
        `)
      }

      throw error
    }

    const {args, flags, ...restParse} = parsed
    const {app, as, confirm, name, wait} = flags
    const servicePlan = args['service:plan']
    // config items passed after `--` land in argv, where oclif also repeats the service:plan arg; drop it
    const argv = (restParse.argv as string[])
      .filter(arg => arg !== servicePlan)

    const config = parseConfig(argv)
    let addon: Heroku.AddOn
    try {
      addon = await createAddon(this.heroku, app, servicePlan, confirm, wait, {
        as,
        config,
        json: this.jsonEnabled(),
        log: message => this.log(message),
        name,
      })
      if (wait) {
        Create.notifier(`heroku addons:create ${addon.name}`, 'Add-on successfully provisioned')
      }
    } catch (error) {
      if (wait) {
        Create.notifier(`heroku addons:create ${servicePlan}`, 'Add-on failed to provision', false)
      }

      throw error
    }

    await this.config.runHook('recache', {addon, app, type: 'addon'})
    this.log(`Run ${color.code('heroku addons:docs ' + (addon?.addon_service?.name || ''))} to view documentation.`)

    return addon
  }
}

function parseConfig(args: string[]) {
  const config: Record<string, boolean | string> = {}
  while (args.length > 0) {
    let key = args.shift() as string
    if (!key.startsWith('--'))
      throw new Error(`Unexpected argument ${key}`)
    key = key.replace(/^--/, '')
    let val
    if (key.includes('=')) {
      [key, ...val] = key.split('=')
      val = val.join('=')
      if (val === 'true') {
        val = true
      }

      config[key] = val
    } else {
      val = args.shift()
      if (!val) {
        config[key] = true
      } else if (val.startsWith('--')) {
        config[key] = true
        args.unshift(val)
      } else {
        config[key] = val
      }
    }
  }

  return config
}
