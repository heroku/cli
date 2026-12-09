import type {AddOn, AddOnAttachment} from '@heroku-cli/schema'
import type {pg} from '@heroku/heroku-cli-util'

import {APIClient} from '@heroku-cli/command'
import {HerokuAPIError} from '@heroku-cli/command/lib/api-client.js'
import {HTTP, HTTPError} from '@heroku/http-call'

import type {ExtendedAddon} from '../pg/types.js'

const addonHeaders = {
  Accept: 'application/vnd.heroku+json; version=3.sdk',
  'Accept-Expansion': 'addon_service,plan',
}

export const appAddon = async function (heroku: APIClient, app: string, id: string, options: AddOnAttachment = {}): Promise<ExtendedAddon> {
  const response = await heroku.post<ExtendedAddon[]>('/actions/addons/resolve', {
    body: {addon: id, addon_service: options.addon_service, app},
    headers: addonHeaders,
  })

  return singularize('addon', options.namespace)(response?.body)
}

const handleNotFound = function (err: {body?: {resource: string}, statusCode: number}, resource: string) {
  if (err.statusCode === 404 && err.body && err.body.resource === resource) {
    return true
  }

  throw err
}

export const addonResolver = async (heroku: APIClient, app: string | undefined, id: string, options?: AddOnAttachment): Promise<ExtendedAddon> => {
  const getAddon = async (addonId: string): Promise<ExtendedAddon> => {
    const response = await heroku.post<ExtendedAddon[]>('/actions/addons/resolve', {
      body: {addon: addonId, addon_service: options?.addon_service, app: null},
      headers: addonHeaders,
    })
    return singularize('addon', options?.namespace || '')(response?.body)
  }

  if (!app || id.includes('::')) {
    return getAddon(id)
  }

  try {
    return await appAddon(heroku, app, id, options)
  } catch (error) {
    // APIClient wraps the HTTPError in a HerokuAPIError when the response has a message.
    const httpError = error instanceof HerokuAPIError ? error.http : error
    if (httpError instanceof HTTPError && httpError.statusCode === 404 && httpError.body?.resource === 'add_on') {
      return getAddon(id)
    }

    throw error
  }
}

// -----------------------------------------------------
// Attachment resolver functions
// originating from `packages/addons-v5/lib/resolve.js`
// -----------------------------------------------------
const filter = function (app: string | undefined, addonService: AddOnAttachment['addon_service']) {
  return (attachments: AddOn[]) => attachments.filter(attachment => {
    if (attachment?.app?.name !== app) {
      return false
    }

    return !(addonService && attachment?.addon_service?.name !== addonService)
  })
}

const attachmentHeaders: Readonly<{Accept: string, 'Accept-Inclusion': string}> = {
  Accept: 'application/vnd.heroku+json; version=3.sdk',
  'Accept-Inclusion': 'addon:plan,config_vars',
}

export const appAttachment = async (heroku: APIClient, app: string | undefined, id: string, options: {
  addon_service?: string,
  namespace?: string
} = {}): Promise<pg.ExtendedAddonAttachment> => {
  const result = await heroku.post<pg.ExtendedAddonAttachment[]>('/actions/addon-attachments/resolve', {
    body: {addon_attachment: id, addon_service: options.addon_service, app}, headers: attachmentHeaders,
  })
  return singularize('addon_attachment', options.namespace)(result.body)
}

export const attachmentResolver = async (heroku: APIClient, app: string | undefined, id: string, options: {
  addon_service?: string,
  namespace?: string
} = {}) => {
  async function getAttachment(id: string | undefined): Promise<AddOnAttachment | void> {
    try {
      const result: HTTP<AddOnAttachment[]> = await heroku.post('/actions/addon-attachments/resolve', {
        body: {addon_attachment: id, addon_service: options.addon_service, app: null}, headers: attachmentHeaders,
      })
      return singularize('addon_attachment', options.namespace || '')(result.body)
    } catch (error) {
      if (error instanceof HerokuAPIError) {
        handleNotFound(error.http, 'add_on attachment')
      }
    }
  }

  async function getAppAddonAttachment(addon: ExtendedAddon, app: string | undefined): Promise<AddOnAttachment | void> {
    try {
      const result: HTTP<AddOn[]> = await heroku.get(`/addons/${encodeURIComponent(addon.id ?? '')}/addon-attachments`, {headers: attachmentHeaders})
      const matches = filter(app, options.addon_service)(result.body)
      return singularize('addon_attachment', options.namespace)(matches)
    } catch (error) {
      const err = error instanceof HerokuAPIError ? error.http : error as NotFound
      handleNotFound(err, 'add_on attachment')
    }
  }

  // first check to see if there is an attachment matching this app/id combo
  try {
    const attachment = await (!app || id.includes('::') ? getAttachment(id) : appAttachment(heroku, app, id, options))
    if (attachment) {
      return attachment
    }
  } catch {}

  // if no attachment, look up an add-on that matches the id
  // If we were passed an add-on slug, there still could be an attachment
  // to the context app. Try to find and use it so `context_app` is set
  // correctly in the SSO payload.

  if (app) {
    try {
      const addon = await resolveAddon(heroku, app, id, options)
      return await getAppAddonAttachment(addon, app)
    } catch (error) {
      const err = error instanceof HerokuAPIError ? error.http : error as NotFound
      handleNotFound(err, 'add_on attachment')
    }
  }
}
// -----------------------------------------------------
// END
// -----------------------------------------------------

const addonResolverMap = new Map<string, ReturnType<typeof addonResolver>>()

export async function resolveAddon(...args: Parameters<typeof addonResolver>): ReturnType<typeof addonResolver> {
  const [, app, id, options] = args
  const key = `${app}|${id}|${options?.addon_service ?? ''}`
  const promise: ReturnType<typeof addonResolver> = addonResolverMap.get(key) || addonResolver(...args)
  try {
    await promise
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    addonResolverMap.has(key) || addonResolverMap.set(key, promise)
  } catch {
    addonResolverMap.delete(key)
  }

  return promise
}

resolveAddon.cache = addonResolverMap

export class NotFound extends Error {
  public readonly id = 'not_found'
  public readonly message = 'Couldn\'t find that addon.'
  public readonly statusCode = 404
}

export class AmbiguousError extends Error {
  public readonly body: {id: string, message: string}
  public readonly message: string
  public readonly statusCode = 422

  constructor(public readonly matches: {name?: string}[], public readonly type: string) {
    super()
    this.message = `Ambiguous identifier; multiple matching add-ons found: ${matches.map(match => match.name).join(', ')}.`
    this.body = {id: 'multiple_matches', message: this.message}
  }
}

function singularize(type?: null | string, namespace?: null | string) {
  return <T extends {name?: string, namespace?: null | string}>(matches: T[]): T => {
    if (namespace) {
      matches = matches.filter(m => m.namespace === namespace)
    } else if (matches.length > 1) {
      // In cases that aren't specific enough, filter by namespace
      matches = matches.filter(m => !Reflect.has(m, 'namespace') || m.namespace === null)
    }

    switch (matches.length) {
      case 0: {
        throw new NotFound()
      }

      case 1: {
        return matches[0]
      }

      default: {
        throw new AmbiguousError(matches, type ?? '')
      }
    }
  }
}
