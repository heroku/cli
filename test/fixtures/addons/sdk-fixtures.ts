import type {DescribedAddOn} from '@heroku/sdk/resources/platform/add-on'
import type {
  AddOn, AddOnAttachment, AddOnService, Plan, Release,
} from '@heroku/types/3.sdk'

// Complete records with fixed IDs and timestamps for addons --json snapshots.

const appRef = {id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', name: 'example'}
const otherAppRef = {id: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e', name: 'example-staging'}
const serviceRef = {id: '062a1cc7-f79f-404c-9f91-135f70175577', name: 'heroku-postgresql'}

export const service = {
  cli_plugin_name: null,
  created_at: '2013-10-24T17:21:05Z',
  human_name: 'Heroku Postgres',
  id: serviceRef.id,
  name: serviceRef.name,
  state: 'ga',
  supported_generations: [{id: '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f', name: 'cedar'}],
  supports_multiple_installations: true,
  supports_sharing: true,
  updated_at: '2026-01-02T00:00:00Z',
} satisfies AddOnService

export const redisService = {
  cli_plugin_name: 'heroku-redis',
  created_at: '2014-09-30T21:45:10Z',
  human_name: 'Heroku Key-Value Store',
  id: '5bbf672c-07f6-49c2-9c16-f1dcb96784db',
  name: 'heroku-redis',
  state: 'ga',
  supported_generations: [{id: '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f', name: 'cedar'}],
  supports_multiple_installations: true,
  supports_sharing: true,
  updated_at: '2026-01-02T00:00:00Z',
} satisfies AddOnService

function plan(name: string, humanName: string, id: string, price: Plan['price'], isDefault = false) {
  return {
    addon_service: serviceRef,
    compliance: null,
    created_at: '2026-01-01T00:00:00Z',
    default: isDefault,
    description: `Heroku Postgres ${humanName}`,
    human_name: humanName,
    id,
    installable_inside_private_network: false,
    installable_outside_private_network: true,
    name,
    price,
    space_default: false,
    state: 'public',
    updated_at: '2026-01-02T00:00:00Z',
    visible: true,
  } satisfies Plan
}

/** In the SDK's order: ascending by `price.cents`, so the $0 contract plan comes first. */
export const plans = [
  plan('heroku-postgresql:enterprise', 'Enterprise', '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f', {
    cents: 0, contract: true, metered: false, unit: 'month',
  }),
  plan('heroku-postgresql:essential-0', 'Essential 0', '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', {
    cents: 500, contract: false, metered: false, unit: 'month',
  }, true),
  plan('heroku-postgresql:standard-0', 'Standard 0', '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e', {
    cents: 5000, contract: false, metered: false, unit: 'month',
  }),
] satisfies Plan[]

export const addon = {
  actions: [],
  addon_service: serviceRef,
  app: appRef,
  billed_price: {
    cents: 500, contract: false, metered: false, unit: 'month',
  },
  billing_entity: {id: appRef.id, name: appRef.name, type: 'app'},
  config_vars: ['DATABASE_URL'],
  created_at: '2026-01-01T00:00:00Z',
  id: '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a',
  name: 'postgresql-curved-12345',
  plan: {id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', name: 'heroku-postgresql:essential-0'},
  provider_id: 'resource123@heroku.com',
  state: 'provisioned',
  updated_at: '2026-01-02T00:00:00Z',
  web_url: 'https://addons-sso.heroku.com/apps/a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d/addons/4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a',
} satisfies AddOn

export const redisAddon = {
  actions: [],
  addon_service: {id: redisService.id, name: redisService.name},
  app: otherAppRef,
  billed_price: {
    cents: 300, contract: false, metered: false, unit: 'month',
  },
  billing_entity: {id: otherAppRef.id, name: otherAppRef.name, type: 'app'},
  config_vars: ['REDIS_URL'],
  created_at: '2026-01-01T00:00:00Z',
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
  name: 'redis-shallow-67890',
  plan: {id: '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c', name: 'heroku-redis:mini'},
  provider_id: 'resource456@heroku.com',
  state: 'provisioned',
  updated_at: '2026-01-02T00:00:00Z',
  web_url: null,
} satisfies AddOn

export const provisioningAddon = {
  ...addon,
  config_vars: [],
  provision_message: 'Your database is being created.',
  state: 'provisioning',
} satisfies AddOn

export const attachment = {
  addon: {app: appRef, id: addon.id, name: addon.name},
  app: appRef,
  created_at: '2026-01-01T00:00:00Z',
  id: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
  log_input_url: null,
  name: 'DATABASE',
  namespace: null,
  updated_at: '2026-01-02T00:00:00Z',
  web_url: 'https://addons-sso.heroku.com/apps/a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d/addons/4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a',
} satisfies AddOnAttachment

/** The `example` app's database attached to another app. */
export const foreignAttachment = {
  ...attachment,
  app: otherAppRef,
  id: '8b9c0d1e-2f3a-4b4c-8d5e-6f7a8b9c0d1e',
  name: 'EXAMPLE_DATABASE',
  web_url: null,
} satisfies AddOnAttachment

/** An attachment between apps and add-ons that have nothing to do with `example`. */
export const unrelatedAttachment = {
  addon: {app: otherAppRef, id: redisAddon.id, name: redisAddon.name},
  app: otherAppRef,
  created_at: '2026-01-01T00:00:00Z',
  id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
  log_input_url: null,
  name: 'REDIS',
  namespace: null,
  updated_at: '2026-01-02T00:00:00Z',
  web_url: null,
} satisfies AddOnAttachment

/** `example-staging`'s Redis attached to `example`: the API doesn't list it with `example`'s add-ons. */
export const hiddenAddonAttachment = {
  ...unrelatedAttachment,
  app: appRef,
  id: 'ad1e2f3a-4b5c-4d6e-8f7a-9b0c1d2e3f4a',
  name: 'STAGING_REDIS',
} satisfies AddOnAttachment

export const describedAddon = {
  ...addon,
  attachments: [attachment, foreignAttachment],
} satisfies DescribedAddOn

export const release = {
  addon_plan_names: ['heroku-postgresql:essential-0'],
  app: appRef,
  artifacts: [],
  created_at: '2026-01-02T00:00:00Z',
  current: true,
  description: 'Attach DATABASE (@ref:postgresql-curved-12345)',
  eligible_for_rollback: true,
  id: '0d1e2f3a-4b5c-4d6e-8f7a-8b9c0d1e2f3a',
  oci_image: null,
  output_stream_url: null,
  slug: {id: '1e2f3a4b-5c6d-4e7f-8a8b-9c0d1e2f3a4b'},
  status: 'succeeded',
  updated_at: '2026-01-02T00:00:00Z',
  user: {email: 'developer@example.com', id: 'd7760946-8565-43f7-b4c0-7abf654c3a3c'},
  version: 42,
} satisfies Release
