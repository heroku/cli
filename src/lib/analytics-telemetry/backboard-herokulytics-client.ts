import type {APIClient} from '@heroku-cli/command'

import {HTTP} from '@heroku/http-call'
import fs from 'fs-extra'
import path from 'node:path'

import HerokulyticsConfig from './herokulytics-config.js'
import {
  apiClientConfig, HerokulyticsConfigFields, HerokulyticsData, telemetryDebug,
} from './telemetry-config.js'
import {describeError} from './telemetry-scrubbing.js'

export interface AnalyticsInterface {
  event: string;
  properties: {
    cli: string;
    command: string;
    completion: number;
    install_id: string;
    language: string;
    os: string;
    plugin: string;
    plugin_version: string;
    shell: string;
    valid: boolean;
    version: string;
  };
  source: string;
}

// The client only reads {id, plugin} off Command, and every producer of
// RecordOpts (the prerun hook, the worker) builds exactly this shape.
// Widening to oclif's Command.Class hid a divergence risk without buying
// any real type information.
export interface RecordOpts {
  Command: HerokulyticsData['Command'];
}

export {apiClientConfig} from './telemetry-config.js'

export default class BackboardHerokulyticsClient {
  config: HerokulyticsConfigFields
  http: ReturnType<typeof HTTP.create>
  userConfig!: HerokulyticsConfig
  private heroku: APIClient | undefined
  private isInitialized = false

  constructor(config: HerokulyticsConfigFields) {
    this.config = config
    this.http = HTTP.create({
      headers: {'user-agent': config.userAgent},
    })
  }

  get authorizationToken(): string | undefined {
    return this.heroku?.auth
  }

  get url(): string {
    return process.env.HEROKU_ANALYTICS_URL || 'https://backboard.heroku.com/hamurai'
  }

  async _acAnalytics(id: string): Promise<number> {
    if (id === 'autocomplete:__suggest') return 0
    const root = path.join(this.config.cacheDir, 'autocomplete', 'completion_analytics')
    const meta = {
      cmd: fs.pathExists(path.join(root, 'command')),
      flag: fs.pathExists(path.join(root, 'flag')),
      value: fs.pathExists(path.join(root, 'value')),
    }
    let score = 0
    if (await meta.cmd) score += 1
    if (await meta.flag) score += 2
    if (await meta.value) score += 4
    if (await fs.pathExists(root)) await fs.remove(root)
    return score
  }

  async send(opts: RecordOpts) {
    const mcpMode = process.env.HEROKU_MCP_MODE === 'true'
    const mcpServerVersion = process.env.HEROKU_MCP_SERVER_VERSION || 'unknown'
    const {id, plugin} = opts.Command
    if (!plugin) {
      telemetryDebug('No plugin found for Herokulytics analytics')
      return
    }

    // The opt-out is checked before the login is read, so a user who opted
    // out doesn't pay for loading @heroku-cli/command.
    await this.ensureInitialized()
    if (this.userConfig.skipAnalytics) {
      telemetryDebug('Analytics skipped (user config)')
      return
    }

    await this.readLogin()

    const analyticsData: AnalyticsInterface = {
      event: id,
      properties: {
        cli: this.config.name,
        command: id,
        completion: await this._acAnalytics(id),
        install_id: this.userConfig.install,
        language: 'node',
        os: this.config.platform,
        plugin: plugin.name,
        plugin_version: plugin.version,
        shell: this.config.shell,
        valid: true,
        version: `${this.config.version}${mcpMode ? ` (MCP ${mcpServerVersion})` : ''}`,
      },
      source: 'cli',
    }

    telemetryDebug('Herokulytics payload: %O', {
      command: analyticsData.event,
      install_id: analyticsData.properties.install_id,
      plugin: analyticsData.properties.plugin,
      version: analyticsData.properties.version,
    })

    const data = Buffer.from(JSON.stringify(analyticsData)).toString('base64')
    telemetryDebug('Sending to Herokulytics endpoint: %s', this.url)

    if (this.authorizationToken) {
      return this.http.get(`${this.url}?data=${data}`, {headers: {authorization: `Bearer ${this.authorizationToken}`}})
        .then(() => telemetryDebug('Successfully sent Herokulytics data'))
        .catch(error => telemetryDebug('Error sending to Herokulytics: %s', describeError(error)))
    }

    return this.http.get(`${this.url}?data=${data}`)
      .then(() => telemetryDebug('Successfully sent Herokulytics data'))
      .catch(error => telemetryDebug('Error sending to Herokulytics: %s', describeError(error)))
  }

  private async ensureInitialized(): Promise<void> {
    if (this.isInitialized) {
      return
    }

    telemetryDebug('Initializing Herokulytics client...')
    this.isInitialized = true
    this.userConfig = new HerokulyticsConfig(this.config)
    await this.userConfig.init()
    telemetryDebug('Herokulytics client initialized (install_id: %s)', this.userConfig.install)
  }

  private async readLogin(): Promise<void> {
    if (this.heroku) return
    const {APIClient} = await import('@heroku-cli/command')
    this.heroku = new APIClient(apiClientConfig(this.config))
    await this.heroku.getAuth()
  }
}
