import type {AddOn, AddOnAttachment} from '@heroku/types/3.sdk'

import {APIClient, Command, flags} from '@heroku-cli/command'
import * as Heroku from '@heroku-cli/schema'
import {color, hux} from '@heroku/heroku-cli-util'
import _ from 'lodash'

import {formatPrice, formatState, grandfatheredPrice} from '../../lib/addons/util.js'
import {createSDK} from '../../lib/sdk.js'
import {huxTableNoWrapOptions} from '../../lib/utils/table-utils.js'

// The Platform expands nested addon_service and plan when this header is set.
const ADDON_EXPANSION_HEADERS = {
  Accept: 'application/vnd.heroku+json; version=3.sdk',
  'Accept-Expansion': 'addon_service,plan',
}

// SDK resource types use required fields while @heroku-cli/schema uses
// optional fields for the same shapes. This cast bridges the gap until
// the codebase fully migrates off @heroku-cli/schema.
function asSchemaBased<T>(value: unknown): T {
  return value as T
}

const topic = 'addons'

/**
 * The `--json` document: the add-ons and their attachments as the API returned them.
 * Without an app, attachments aren't fetched and `attachments` is empty.
 */
export type AddonsDocument = {
  addons: AddOn[]
  attachments: AddOnAttachment[]
}

type Log = (message?: string) => void

export default class Addons extends Command {
  static description = `Lists your add-ons and attachments.

  The default filter applied depends on whether you are in a Heroku app
  directory. If so, the --app flag is implied. If not, the default of --all
  is implied. Explicitly providing either flag overrides the default
  behavior.
  `
  static enableJsonFlag = true
  static examples = [
    `${color.command(`heroku ${topic} --all`)}`,
    `${color.command(`heroku ${topic} --app acme-inc-www`)}`,
  ]
  static flags = {
    all: flags.boolean({char: 'A', description: 'show add-ons and attachments for all accessible apps'}),
    app: flags.app(),
    'no-wrap': flags.noWrap(),
    remote: flags.remote(),
  }
  static topic = topic
  static usage = 'addons [--all|--app APP]'

  public async run(): Promise<AddonsDocument> {
    const {flags} = await this.parse(Addons)
    const app = flags.all ? undefined : flags.app

    const document = await fetchAddons(this.heroku, app)

    const log: Log = message => this.log(message)
    const addons = joinAttachments(document, app)
    if (app) displayForApp(log, app, addons, flags['no-wrap'])
    else displayAll(log, addons, flags['no-wrap'])

    return document
  }
}

export function renderAttachment(attachment: Heroku.AddOnAttachment, app: string, isLast = false): string {
  const line = isLast ? '\u2514\u2500' : '\u251C\u2500'
  const attName = formatAttachment(attachment, attachment.app?.name !== app)
  return ` ${color.gray(line)} ${attName}`
}

async function fetchAddons(api: APIClient, app?: string): Promise<AddonsDocument> {
  const {platform} = createSDK(api)
  if (!app) {
    // The global /addons endpoint doesn't support Accept-Expansion, and
    // attachments aren't listed globally.
    return {addons: await platform.addOn.list(), attachments: []}
  }

  // Apply Accept-Expansion only on add-on list calls (the attachments
  // endpoints don't need it).
  const addonsResponse = platform.withHeaders(ADDON_EXPANSION_HEADERS).addOn.listByApp(app)
  const sudoHeaders = JSON.parse(process.env.HEROKU_HEADERS || '{}')
  // Because the root /addon-attachments endpoint won't include relevant
  // attachments when sudo-ing for another app, use the app-scoped call and
  // sacrifice listing foreign attachments. Otherwise list every attachment
  // so foreign attachments of the app's add-ons show up.
  const attachmentsResponse = sudoHeaders['X-Heroku-Sudo'] && !sudoHeaders['X-Heroku-Sudo-User']
    ? platform.addOnAttachment.listByApp(app)
    : platform.addOnAttachment.list()

  const [addons, allAttachments] = await Promise.all([addonsResponse, attachmentsResponse])
  // The unscoped attachment list covers every app the user can access. Keep every
  // attachment of the add-ons that belong to this app or are attached to it,
  // including add-ons the API didn't return.
  const isApp = (ref: {id: string, name: string}) => ref.name === app || ref.id === app
  const addonIds = new Set([
    ...addons.map(addon => addon.id),
    ...allAttachments.filter(att => isApp(att.app)).map(att => att.addon.id),
  ])
  const attachments = allAttachments.filter(att => addonIds.has(att.addon.id))
  return {addons, attachments}
}

/**
 * Build the rows the human views render: each add-on with its attachments and
 * grandfathered price, plus a placeholder for attachments whose add-on the API
 * didn't return. Works on copies so the `--json` document stays untouched.
 */
function joinAttachments({addons: addonsRaw, attachments}: AddonsDocument, app?: string): Heroku.AddOn[] {
  function isRelevantToApp(addon: Heroku.AddOn) {
    return !app || addon.app?.name === app || _.some(addon.attachments, att => att.app.name === app)
  }

  const groupedAttachments = _.groupBy(asSchemaBased<Heroku.AddOnAttachment[]>(attachments), 'addon.id')
  const addons: Heroku.AddOn[] = []
  for (const raw of asSchemaBased<Heroku.AddOn[]>(addonsRaw)) {
    const addon: Heroku.AddOn = {
      ...raw,
      attachments: groupedAttachments[raw.id as string] || [],
      plan: raw.plan ? {...raw.plan, price: grandfatheredPrice(raw)} : raw.plan,
    }
    delete groupedAttachments[raw.id as string]
    if (isRelevantToApp(addon)) {
      addons.push(addon)
    }
  }

  // Any attachments left didn't have a corresponding add-on record in API.
  // This can be due to certain types of permissions issues, so check if the
  // attachment looks relevant to the app, and then render whatever we have.
  for (const atts of _.values(groupedAttachments)) {
    const inaccessibleAddon = {
      addon_service: {}, app: atts[0].addon!.app, attachments: atts, name: atts[0].addon!.name, plan: {},
    }
    if (isRelevantToApp(inaccessibleAddon)) {
      addons.push(inaccessibleAddon)
    }
  }

  return addons
}

function displayAll(log: Log, addons: Heroku.AddOn[], noWrap = false) {
  addons = _.sortBy(addons, 'app.name', 'plan.name', 'addon.name')
  if (addons.length === 0) {
    log('No add-ons.')
    return
  }

  /* eslint-disable perfectionist/sort-objects */
  log(hux.table(
    addons,
    {
      'Owning App': {
        get: ({app}) => color.app(app?.name || ''),
      },
      'Add-on': {
        get: ({name}) => color.addon(name || ''),
      },
      Plan: {
        get({plan}) {
          if (plan === undefined)
            return color.inactive('?')
          return plan.name
        },
      },
      Price: {
        get({plan}) {
          if (plan?.price === undefined)
            return color.inactive('?')
          return formatPrice({hourly: true, price: plan?.price})
        },
      },
      'Max Price': {
        get({plan}) {
          if (plan?.price === undefined)
            return color.inactive('?')
          return formatPrice({hourly: false, price: plan?.price})
        },
      },

      State: {
        get({state}) {
          let result: string = state || ''
          switch (state) {
            case 'provisioned': {
              result = 'created'
              break
            }

            case 'provisioning': {
              result = 'creating'
              break
            }

            case 'deprovisioned': {
              result = 'errored'
            }
          }

          return result
        },
      },
    },
    huxTableNoWrapOptions(noWrap),
  ))
  /* eslint-enable perfectionist/sort-objects */
}

function displayForApp(log: Log, app: string, addons: Heroku.AddOn[], noWrap = false) {
  if (addons.length === 0) {
    log(`No add-ons for app ${app}.`)
    return
  }

  const isForeignApp = (attOrAddon: Heroku.AddOn | Heroku.AddOnAttachment) => attOrAddon.app?.name !== app
  function presentAddon(addon: Heroku.AddOn) {
    const name = color.addon(addon.name || '')
    let service = addon.addon_service?.name
    if (service === undefined) {
      service = color.gray('?')
    }

    const addonLine = `${service} (${name})`
    const atts = _.sortBy(addon.attachments, isForeignApp, 'app.name', 'name')
    const attLines = atts.map((attachment, idx) => {
      const isLast = (idx === addon.attachments.length - 1)
      return renderAttachment(attachment, app, isLast)
    })
    const lines = [addonLine, ...attLines]
    if (noWrap) {
      return lines.join('  ')
    }

    return `${lines.join('\n')}\n`
  }

  addons = _.sortBy(addons, isForeignApp, 'plan.name', 'name')
  log()
  log(hux.table(
    addons,
    {
      'Add-on': {get: presentAddon},
      Plan: {
        get: ({plan}) => plan && plan.name !== undefined
          ? plan.name.replace(/^[^:]+:/, '')
          : color.inactive('?'),
      },
      Price: {
        get(addon) {
          if (addon.app?.name === app) {
            return formatPrice({hourly: true, price: addon.plan?.price})
          }

          return color.gray(`(billed to ${color.app(addon.app?.name || '')} app)`)
        },
      },
      // eslint-disable-next-line perfectionist/sort-objects
      'Max Price': {
        get(addon) {
          if (addon.app?.name === app) {
            return formatPrice({hourly: false, price: addon.plan?.price})
          }

          return color.gray(`(billed to ${color.app(addon.app?.name || '')} app)`)
        },
      },
      State: {
        get: ({state}) => formatState(state || ''),
      },
    },
    huxTableNoWrapOptions(noWrap),
  ))
  log(`The table above shows add-ons and the attachments to the current app (${color.app(app)}) or other apps.\n  `)
}

function formatAttachment(attachment: Heroku.AddOnAttachment, showApp = true) {
  const attName = color.attachment(attachment.name || '')
  const output = [color.gray('as'), attName]
  if (showApp) {
    const appInfo = `on ${color.app(attachment.app?.name || '')} app`
    output.push(color.gray(appInfo))
  }

  return output.join(' ')
}
