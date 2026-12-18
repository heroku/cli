import {hux} from '@heroku/heroku-cli-util'
import {OauthAuthorization} from '@heroku/types/3.sdk'
import {addSeconds, formatDistanceToNow} from 'date-fns'

import formatDate from '../certs/format-date.js'

// expires_in is the seconds left when the API responded. It's null for a token that doesn't expire and
// missing when there's no access token, as with OAuth app grants.
export function formatExpiry(expiresIn?: null | number): string | undefined {
  if (expiresIn === null || expiresIn === undefined) return undefined
  if (expiresIn <= 0) return 'expired'
  const date = addSeconds(new Date(), expiresIn)
  return `${formatDate(date.toISOString())} (in ${formatDistanceToNow(date)})`
}

export function format(auth: OauthAuthorization): string {
  interface StyledObject {
    Client?: string;
    Description: string | undefined;
    'Expires at'?: string;
    ID: string | undefined;
    'Redirect URI'?: string;
    Scope: string | undefined;
    Token?: string;
    'Updated at'?: string;
  }
  /* eslint-disable perfectionist/sort-objects */
  const obj: StyledObject = {
    Client: '<none>',
    ID: auth.id,
    Description: auth.description,
    Scope: auth.scope ? auth.scope.join(',') : undefined,
  }
  /* eslint-enable perfectionist/sort-objects */
  if (auth.client) {
    obj.Client = auth.client.name
    obj['Redirect URI'] = auth.client.redirect_uri
  }

  if (auth.access_token) {
    obj.Token = auth.access_token.token
    if (auth.updated_at) {
      obj['Updated at'] = `${formatDate(auth.updated_at)} (${formatDistanceToNow(new Date(auth.updated_at))} ago)`
    }

    const expiry = formatExpiry(auth.access_token.expires_in)
    if (expiry) obj['Expires at'] = expiry
  }

  return hux.styledObject(obj, [
    'Client',
    'Redirect URI',
    'ID',
    'Description',
    'Scope',
    'Token',
    'Expires at',
    'Updated at',
  ])
}
