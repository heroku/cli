import type {ConfigVar, Release} from '@heroku/types/3.sdk'

/** The app's config vars before the test's update. */
export const configBefore = {
  DATABASE_URL: 'postgres://user:pass@ec2-1-2-3-4.compute-1.amazonaws.com:5432/d8abc',
  LANG: 'en_US.UTF-8',
  RAILS_ENV: 'production',
} satisfies ConfigVar

/** The release a config update created. */
export const configRelease = {
  addon_plan_names: [],
  app: {id: '6f3b8b9a-1c2d-4e5f-8a9b-0c1d2e3f4a5b', name: 'myapp'},
  artifacts: [],
  created_at: '2026-01-02T00:00:00Z',
  current: true,
  description: 'Set RAILS_ENV, NEW_FLAG config vars',
  eligible_for_rollback: true,
  id: '0d1e2f3a-4b5c-4d6e-8f7a-8b9c0d1e2f3a',
  oci_image: null,
  output_stream_url: null,
  slug: {id: '1e2f3a4b-5c6d-4e7f-8a8b-9c0d1e2f3a4b'},
  status: 'succeeded',
  updated_at: '2026-01-02T00:00:00Z',
  user: {email: 'developer@example.com', id: 'd7760946-8565-43f7-b4c0-7abf654c3a3c'},
  version: 10,
} satisfies Release

/** The app's newest release before the test's update. */
export const previousRelease = {
  ...configRelease,
  description: 'Deploy 3f2a1b0c',
  id: '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
  version: 9,
} satisfies Release
