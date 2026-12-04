import {Command, flags} from '@heroku-cli/command'
import {color, hux} from '@heroku/heroku-cli-util'
import {HerokuSDK} from '@heroku/sdk'
import {Args, ux} from '@oclif/core'

import {escapeControlCharacters} from '../../lib/config/escape.js'
import {parse, quote} from '../../lib/config/quote.js'
import {EditorFactory} from '../../lib/config/util.js'
import {lazyModuleLoader} from '../../lib/lazy-module-loader.js'
import {createSDK} from '../../lib/sdk.js'

type Platform = HerokuSDK['platform']

interface Config {
  [key: string]: string;
}
interface UploadConfig {
  [key: string]: null | string;
}

export default class ConfigEdit extends Command {
  static args = {
    key: Args.string({description: 'edit a single key', optional: true}),
  }
  static description = `interactively edit config vars
This command opens the app config in a text editor set by $VISUAL or $EDITOR.
Any variables added/removed/changed will be updated on the app after saving and closing the file.`
  static examples = [
    `# edit with vim
${color.command('EDITOR="vim" heroku config:edit')}`,
    `# edit with emacs
${color.command('EDITOR="emacs" heroku config:edit')}`,
    `# edit with pico
${color.command('EDITOR="pico" heroku config:edit')}`,
    `# edit with atom editor
${color.command('VISUAL="atom --wait" heroku config:edit')}`,
  ]
  static flags = {
    app: flags.app({required: true}),
    remote: flags.remote(),
  }
  app!: string

  async run() {
    const {platform} = createSDK(this.heroku)
    const _ = await lazyModuleLoader.loadLodash()

    const {args: {key}, flags: {app}} = await this.parse(ConfigEdit)
    this.app = app
    ux.action.start('Fetching config')
    const original = await this.fetchLatestConfig(platform)
    ux.action.stop()
    let newConfig = {...original}
    const prefix = `heroku-${app}-config-`
    const editor = EditorFactory.createEditor()
    if (key) {
      newConfig[key] = await editor.edit(original[key], {prefix})
      if (!original[key].endsWith('\n') && newConfig[key].endsWith('\n')) newConfig[key] = newConfig[key].slice(0, -1)
    } else {
      const s = await editor.edit(configToString(original), {postfix: '.sh', prefix})
      newConfig = stringToConfig(s)
    }

    if (!await this.diffPrompt(original, newConfig, _)) return
    ux.action.start('Verifying new config')
    await this.verifyUnchanged(original, _, platform)
    ux.action.start('Updating config')
    removeDeleted(newConfig, original)
    await this.updateConfig(newConfig, platform)
    ux.action.stop()
  }

  private async diffPrompt(original: Config, newConfig: Config, _: any): Promise<boolean> {
    if (_.isEqual(original, newConfig)) {
      this.warn('no changes to config')
      return false
    }

    ux.stdout()
    ux.stdout('Config Diff:')
    showDiff(original, newConfig, _)
    ux.stdout()
    return hux.confirm(`Update config on ${color.app(this.app)} with these values?`)
  }

  private async fetchLatestConfig(platform: Platform) {
    const original = await platform.configVar.infoForApp(this.app)
    return original
  }

  private async updateConfig(newConfig: UploadConfig, platform: Platform) {
    await platform.configVar.update(this.app, newConfig)
  }

  private async verifyUnchanged(original: Config, _: any, platform: Platform) {
    const latest = await this.fetchLatestConfig(platform)
    if (!_.isEqual(original, latest)) {
      throw new Error('Config changed on server. Refusing to update.')
    }
  }
}

export function stringToConfig(s: string): Config {
  return s.split('\n').reduce((config: Config, line: string): Config => {
    const error = () => {
      throw new Error(`Invalid line: ${line}`)
    }

    if (!line) return config
    const i = line.indexOf('=')
    if (i === -1) error()
    config[line.slice(0, i)] = parse(line.slice(i + 1)) || ''
    return config
  }, {})
}

function allKeys(a: Config, b: Config, _: any): string[] {
  return _.uniq([...Object.keys(a), ...Object.keys(b)].sort())
}

function configToString(config: Config): string {
  return Object.keys(config)
    .sort()
    .map(key => `${key}=${quote(config[key])}`)
    .join('\n')
}

function removeDeleted(newConfig: UploadConfig, original: Config) {
  for (const k of Object.keys(original)) {
    // The api accepts empty strings
    // as valid env var values
    // In JS an empty string is false
    if (!newConfig[k] && newConfig[k] !== '') newConfig[k] = null
  }
}

function showDiff(from: Config, to: Config, _: any) {
  for (const k of allKeys(from, to, _)) {
    if (from[k] === to[k]) continue
    if (k in from) {
      ux.stdout(color.red(`- ${escapeControlCharacters(`${k}=${quote(from[k])}`)}`))
    }

    if (k in to) {
      ux.stdout(color.green(`+ ${escapeControlCharacters(`${k}=${quote(to[k])}`)}`))
    }
  }
}
