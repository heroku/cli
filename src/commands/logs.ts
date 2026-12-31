import {Command, flags} from '@heroku-cli/command'
import {ProcessTypeCompletion} from '@heroku-cli/command/lib/completions.js'
import * as color from '@heroku/heroku-cli-util/color'
import {ux} from '@oclif/core/ux'
import tsheredoc from 'tsheredoc'

import {LogDisplayer} from '../lib/run/log-displayer.js'

const heredoc = tsheredoc
const defaultLogLines = 100
// Cedar log sessions reject a lines value above this platform limit.
const maxLogLines = 1500

function logWindowStart(offsets: {hour?: number, minutes?: number, seconds?: number}): Date | undefined {
  const hours = offsets.hour ?? 0
  const minutes = offsets.minutes ?? 0
  const seconds = offsets.seconds ?? 0
  if (hours === 0 && minutes === 0 && seconds === 0) return undefined

  const durationSeconds = (((hours * 60) + minutes) * 60) + seconds
  return new Date(Date.now() - (durationSeconds * 1000))
}

export default class Logs extends Command {
  static description = heredoc`
    display recent log output
    disable colors with --no-color, HEROKU_LOGS_COLOR=0, or HEROKU_COLOR=0
  `
  static examples = [
    `${color.command('heroku logs --app=my-app')}`,
    `${color.command('heroku logs --num=50 --app=my-app')}`,
    `${color.command('heroku logs --dyno-name=web-123-456 --app=my-app')}`,
    `${color.command('heroku logs --process-type=web --app=my-app')}`,
    `${color.command('heroku logs --app=my-app --tail')}`,
    `${color.command('heroku logs --hour=1 --app=example-app')}`,
    `${color.command('heroku logs --minutes=30 --app=example-app')}`,
    `${color.command('heroku logs --seconds=10 --app=example-app')}`,
  ]
  static flags = {
    app: flags.app({required: true}),
    'dyno-name': flags.string({
      aliases: ['dyno'],
      char: 'd',
      description: 'only show output from this dyno (such as "web-123-456" or "worker.2")',
    }),
    'force-colors': flags.boolean({
      deprecated: true,
    }),
    hour: flags.integer({
      aliases: ['hours'],
      description: 'only show output from the past N hours (added to --minutes and --seconds)',
      min: 1,
    }),
    minutes: flags.integer({
      aliases: ['minute'],
      char: 'm',
      description: 'only show output from the past N minutes (added to --hour and --seconds)',
      min: 1,
    }),
    // supports-color NPM package will parse ARGV looking for flag `--no-color`, but
    // we need to define it here for OClif not to error out on an inexistent flag.
    'no-color': flags.boolean({
      default: false,
      hidden: true,
      relationships: [
        {flags: ['force-colors'], type: 'none'},
      ],
    }),
    num: flags.integer({
      char: 'n',
      description: 'number of lines to display (ignored for Fir generation apps)',
    }),
    'process-type': flags.string({
      char: 'p',
      completion: ProcessTypeCompletion,
      description: 'only show output from this process type (such as "web" or "worker")',
      relationships: [
        {flags: ['dyno-name', 'ps'], type: 'none'},
      ],
    }),
    ps: flags.string({
      char: 'p',
      completion: ProcessTypeCompletion,
      description: 'hidden alias for type',
      hidden: true,
      relationships: [
        {flags: ['dyno-name'], type: 'none'},
      ],
    }),
    remote: flags.remote(),
    seconds: flags.integer({
      aliases: ['second'],
      description: 'only show output from the past N seconds (added to --hour and --minutes)',
      min: 1,
    }),
    source: flags.string({
      char: 's',
      description: 'only show output from this source (such as "app" or "heroku")',
    }),
    tail: flags.boolean({
      char: 't',
      default: false,
      description: 'continually stream logs (always enabled for Fir-generation apps)',
    }),
  }

  async run() {
    const {flags} = await this.parse(Logs)
    const {app, 'dyno-name': dyno, 'force-colors': forceColors, hour, minutes, num, 'process-type': type, ps, seconds, source, tail} = flags

    if (forceColors)
      ux.warn('The --force-colors flag is deprecated. Use FORCE_COLORS=true to force colors.')

    const since = logWindowStart({hour, minutes, seconds})
    const options = {
      app,
      dyno,
      // A time window needs more than the default page or busy apps only show the last few seconds.
      lines: num || (since ? maxLogLines : defaultLogLines),
      source,
      tail,
      type: type || ps,
      ...(since ? {since} : {}),
    }
    const displayer = new LogDisplayer(this.heroku)
    await displayer.display(options)
  }
}
