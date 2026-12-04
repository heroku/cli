import type {Domain} from '@heroku/types/3.sdk'

// Complete Domain records with fixed IDs and timestamps for --json snapshots.

const app = {id: '01234567-89ab-cdef-0123-456789abcdef', name: 'myapp'}

export const herokuDomain = {
  acm_status: null,
  acm_status_reason: null,
  app,
  cname: null,
  created_at: '2026-01-02T03:04:05Z',
  hostname: 'myapp.herokuapp.com',
  id: '1a2b3c4d-0000-4000-8000-000000000001',
  kind: 'heroku',
  sni_endpoint: null,
  status: 'succeeded',
  updated_at: '2026-01-02T03:04:05Z',
} satisfies Domain

/** A root domain: needs an ALIAS/ANAME record. */
export const apexDomain = {
  acm_status: null,
  acm_status_reason: null,
  app,
  cname: 'apex-target.herokudns.com',
  created_at: '2026-01-03T03:04:05Z',
  hostname: 'example.com',
  id: '1a2b3c4d-0000-4000-8000-000000000002',
  kind: 'custom',
  sni_endpoint: null,
  status: 'pending',
  updated_at: '2026-01-03T03:04:05Z',
} satisfies Domain

/** A subdomain with an SNI endpoint: needs a CNAME record. */
export const wwwDomain = {
  acm_status: null,
  acm_status_reason: null,
  app,
  cname: 'www-target.herokudns.com',
  created_at: '2026-01-04T03:04:05Z',
  hostname: 'www.example.com',
  id: '1a2b3c4d-0000-4000-8000-000000000003',
  kind: 'custom',
  sni_endpoint: {id: '5e6f7a8b-0000-4000-8000-000000000001', name: 'tokyo-1234'},
  status: 'succeeded',
  updated_at: '2026-01-04T03:04:05Z',
} satisfies Domain

/** A root domain under a public suffix (co.nl) that the old urijs check called a subdomain. */
export const publicSuffixApexDomain = {
  acm_status: null,
  acm_status_reason: null,
  app,
  cname: 'nl-target.herokudns.com',
  created_at: '2026-01-05T03:04:05Z',
  hostname: 'example.co.nl',
  id: '1a2b3c4d-0000-4000-8000-000000000004',
  kind: 'custom',
  sni_endpoint: null,
  status: 'succeeded',
  updated_at: '2026-01-05T03:04:05Z',
} satisfies Domain

/** API order is deliberately not alphabetical by hostname. */
export const domainList = [herokuDomain, wwwDomain, apexDomain, publicSuffixApexDomain] satisfies Domain[]
