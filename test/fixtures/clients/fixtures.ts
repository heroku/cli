import type {OauthClient} from '@heroku/types/3.sdk'

// Complete OauthClient records with fixed IDs and timestamps for --json snapshots.
// Secrets are fake; --json returns them exactly as the API does.

export const awesomeClient = {
  created_at: '2026-01-02T03:04:05Z',
  id: 'f6e8d969-129f-42d2-854b-c2eca9d5a42e',
  ignores_delinquent: null,
  name: 'awesome',
  redirect_uri: 'https://myapp.com',
  secret: 'fake-client-secret-0000',
  trusted: false,
  updated_at: '2026-01-03T03:04:05Z',
} satisfies OauthClient

export const zebraClient = {
  created_at: '2026-02-03T04:05:06Z',
  id: '3e4f5a6b-7c8d-4e9f-a0b1-c2d3e4f5a6b7',
  ignores_delinquent: false,
  name: 'zebra',
  redirect_uri: 'https://zebra.example.com/auth/heroku/callback',
  secret: 'fake-client-secret-1111',
  trusted: false,
  updated_at: '2026-02-04T04:05:06Z',
} satisfies OauthClient

/** API order is deliberately not alphabetical by name, so tests can tell the two apart. */
export const clientList = [zebraClient, awesomeClient] satisfies OauthClient[]
