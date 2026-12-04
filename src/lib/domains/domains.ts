import * as Heroku from '@heroku-cli/schema'
import {color, hux} from '@heroku/heroku-cli-util'
import {dnsRecordType} from '@heroku/sdk/resources/platform/domain'

type ClassifiableDomain = Parameters<typeof dnsRecordType>[0]

export function formatDomains(domains: Required<Heroku.Domain>[], message: string): string {
  domains = domains.filter(domain => domain.kind === 'custom')
  const domains_with_type: (Required<Heroku.Domain> & {type: string})[] = domains.map(domain => ({...domain, type: dnsRecordType(domain as ClassifiableDomain) ?? ''}))

  if (domains_with_type.length === 0) {
    return hux.styledHeader(`${message}  Add a custom domain to your app by running ${color.code('heroku domains:add <yourdomain.com>')}`)
  }

  return [
    hux.styledHeader(`${message}  Update your application's DNS settings as follows`),
    hux.table(
      domains_with_type,
      {
        domain: {
          get: ({hostname}) => hostname,
          header: 'Domain',
        },
        recordType: {
          get: ({type}) => type,
          header: 'Record Type',
        },
        // eslint-disable-next-line perfectionist/sort-objects
        dnsTarget: {
          get: ({cname}) => cname,
          header: 'DNS Target',
        },
      },
    ),
  ].join('\n')
}
