import * as Heroku from '@heroku-cli/schema'
import {hux} from '@heroku/heroku-cli-util'
import {addSeconds, formatDistanceToNow} from 'date-fns'

// Fields newer api versions add; an older api sends none of them.
type NamedAuthorization = Heroku.OAuthAuthorization & {
  apps?: Array<{id?: string; name?: string}> | null
  logins?: Array<{created_at?: string; description?: string; expires_at?: null | string; id?: string}> | null
  name?: null | string
  parent?: null | {id?: string; name?: null | string}
}

export function display(auth: NamedAuthorization) {
  interface StyledObject {
    Apps?: string;
    Client?: string;
    Description: string | undefined;
    'Expires at'?: string;
    ID: string | undefined;
    'Login from'?: string;
    Logins?: string[];
    Name?: string;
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
  if (auth.name) obj.Name = auth.name
  if (Array.isArray(auth.apps) && auth.apps.length > 0) obj.Apps = auth.apps.map(a => a.name ?? a.id).join(', ')
  if (auth.parent?.name) obj['Login from'] = auth.parent.name
  if (Array.isArray(auth.logins) && auth.logins.length > 0) {
    obj.Logins = auth.logins.map(l => `${l.description ?? l.id} (${l.expires_at ? `expires ${l.expires_at}` : 'does not expire'})`)
  }

  if (auth.client) {
    obj.Client = auth.client.name
    obj['Redirect URI'] = auth.client.redirect_uri
  }

  if (auth.access_token) {
    obj.Token = auth.access_token.token
    if (auth.updated_at) {
      obj['Updated at'] = `${addSeconds(new Date(auth.updated_at), 0)} (${formatDistanceToNow(new Date(auth.updated_at))} ago)`
    }

    if (auth.access_token.expires_in) {
      const date = addSeconds(new Date(), auth.access_token.expires_in)
      obj['Expires at'] = `${date} (in ${formatDistanceToNow(date)})`
    }
  }

  hux.styledObject(obj, [
    'Client',
    'Redirect URI',
    'ID',
    'Description',
    'Name',
    'Login from',
    'Scope',
    'Apps',
    'Logins',
    'Token',
    'Expires at',
    'Updated at',
  ])
}
