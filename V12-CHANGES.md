# Heroku CLI v12 - User-Facing Changes

## Resolver changes

Many commands now resolve add-ons, add-on attachments, and Postgres databases through `@heroku/sdk` instead of the CLI's local resolvers or `heroku-cli-util`. These behavior changes apply broadly, wherever the new resolvers are used:

- **No global fallback.** An add-on identifier scoped to `--app` that isn't found on that app no longer retries as a global lookup — it fails immediately with a not-found error. Previously, an add-on that existed but wasn't attached to the specified app would still be found via a global retry in the CLI addons/resolve.ts lib file. Exception: `pg:links:create` resolves its remote argument scoped to the app first and then globally, so a remote owned by another app resolves by its add-on name (see the Pg commands section).
- **Specific wrong-service message.** When a database identifier matches an attachment that isn't on the configured Postgres add-on service, the SDK's Postgres database resolver now returns a specific message (`<name> is not a <service> database on <app>. Valid options are: <list>`) instead of the unformatted `Couldn't find that addon.` that `heroku-cli-util` returned.
- **App name added to the "unknown database" message.** When a database identifier doesn't match any attachment at all, `heroku-cli-util`'s fallback already returned `Unknown database: <name>. Valid options are: <list>`; the SDK's Postgres database resolver now returns the same message with the app name added: `Unknown database: <name> on <app>. Valid options are: <list>`.
- **Specific "app not found" message during database resolution.** When a database identifier fails to resolve because the app itself doesn't exist, the SDK's Postgres database resolver now returns `Couldn't find that app: <app>` instead of `heroku-cli-util`'s generic app-not-found error.
- **No color on identifiers in resolver errors.** `heroku-cli-util` colorized the app name in its "no databases" error. The SDK's resolver errors are plain text, so that identifier is no longer colorized.
- **Service name included in the "no databases" error.** The SDK's "no databases" error now names the add-on service it was looking for (`<app> has no <service> databases`), instead of `heroku-cli-util`'s generic `<app> has no databases`.
- **Ambiguous-match wording.** The SDK's ambiguous-identifier error says `multiple matching add-on attachments found: <names>.`, instead of `heroku-cli-util`'s `multiple matching add-ons found: <names>.`
- **Internal error class name in the message prefix.** The SDK's resolver error classes (e.g. `PgDatabaseNotFoundError`, `AddonAttachmentAmbiguousError`) set `name` to their class name, so an uncaught resolver error prints as `<ClassName>: <message>` (e.g. `PgDatabaseNotFoundError: Unknown database: ...`). `heroku-cli-util`'s equivalent errors didn't override `name`, so those showed a plain `Error: <message>`.
- **Extra "Caused by:" line for not-found errors.** The SDK's `PgDatabaseNotFoundError` is constructed with the original resolution error as its `cause`. oclif prints that as an additional `Caused by: <InternalClassName>: <message>` line below the main message.

## Output changes

Commands now render tables, headers, and objects with `@heroku/heroku-cli-util` v11, whose helpers return the rendered text instead of printing it. Output is otherwise byte-for-byte unchanged, except:

- **`--json` output honors a JSON color theme.** Commands with a `--json` flag now print it through oclif's `logJson`, which applies the `json` colors from a user's `theme.json` in the CLI config directory (e.g. `~/.config/heroku/theme.json`) if one is set (set `HEROKU_DISABLE_THEME=true` to ignore it). Without a theme file the output is unchanged.
- **`data:pg:docs` prints its `Opening <url> in <browser> browser…` message to stderr** instead of stdout, like the prompts and warnings around it.
- **Commands that open a browser share one opener.** `apps:open` (`open`), `addons:open`, `addons:docs`, `orgs:open`, `pipelines:open`, `ci:open`, and `pipelines:setup` now open URLs through `heroku-cli-util`'s `openUrl`, still without a keypress prompt. Their status line moves from stdout to stderr and reads `Opening <url> in your default browser…` (previously `Opening <url>...`); `ci:open` and `pipelines:setup` previously printed nothing and now print it too. If the browser launcher can't be started (for example, no `xdg-open` on a headless Linux machine), they warn `We can't open your default browser. Use a different browser or visit <url>.` and exit 1 (`pipelines:setup`, which has already created the pipeline by then, warns and exits 0); previously they failed with the raw spawn error. `data:pg:docs` also exits 1 in that case. `--show-url` still prints only the URL to stdout. Scripts that read the old `Opening <url>...` line from stdout need to read stderr, or use `--show-url` where the command has it.
- **`pg:credentials` shows the rotating-usernames table inside the credential's row.** For a credential that is rotating, the "Usernames currently active for this credential" table was printed above the whole credentials table, separated from the credential it described. It now appears under that heading in the credential's row, as intended.

## Addons commands

- `addons`, `addons:attach`, `addons:create`, `addons:destroy`, `addons:detach`, `addons:docs`, `addons:info`, `addons:open`, `addons:plans`, `addons:rename`, `addons:services`, `addons:upgrade`, and `addons:wait` support `--json`. Setting `HEROKU_CONTENT_TYPE=json` also switches them to JSON output, and errors are printed as a JSON error document. Under `--json` they never prompt: when a confirmation is required, they fail and ask you to re-run with `--confirm <app>`. For `addons:create` and `addons:attach` the API refuses the request before changing anything, so re-running with `--confirm` is safe. Each returns the `@heroku/sdk` records:
  - **(breaking)** `addons --json` returns `{addons, attachments}` instead of an array of add-ons. `addons` is the add-on list as the API returns it. The `attachments` key on each add-on is gone, and so are the placeholder entries for add-ons you can't see. `plan.price` is the plan's list price; the price the app is billed, which the array used to put in `plan.price`, is in `billed_price`. With an app, `attachments` lists every attachment of the app's add-ons and of the add-ons attached to the app. When `HEROKU_SUDO` is set without a sudo user, it lists only the attachments on the app. With `--all` or no app, attachments aren't fetched and `attachments` is `[]`. To get an add-on's attachments, use `addons:info --json`, or join on the add-on ID: `heroku addons -a myapp --json | jq --arg id "$ID" '.attachments[] | select(.addon.id == $id)'` (previously `jq '.[] | select(.id == $id) | .attachments'`).
  - **(breaking)** `addons:plans --json` returns the plans in the API's price order. Contract plans no longer sort last; the table still lists them last.
  - `addons:services` returns the add-on service list, unchanged from before.
  - `addons:info` returns the add-on with its `attachments`. Its `plan.price` is the price the app is billed (from `billed_price`), as in the human output.
  - `addons:create` returns the add-on. Without `--wait`, it's the add-on as created, which may still be `provisioning`; with `--wait`, it's the add-on once provisioned.
  - `addons:attach` returns `{attachment, release}` and `addons:detach` returns `{attachment, release}` with the removed attachment. `release` is the app's latest release and is omitted when the app has none.
  - `addons:upgrade` and `addons:rename` return the updated add-on.
  - `addons:destroy` returns the add-ons it destroyed. Without `--wait`, an add-on that's still being destroyed has `state: "deprovisioning"`.
  - `addons:wait` returns the add-ons it waited for as they ended up: `provisioned`, or `deprovisioned` (the last record seen, once the add-on is gone). It returns `[]` when none were pending.
  - `addons:docs` and `addons:open` return `{url}` and don't open a browser. `addons:open --json` fails when `HEROKU_SUDO` is set, because the sudo login URL carries single-use tokens.
- `addons:destroy` with add-ons on more than one app checks the confirmation for every app before destroying anything. Previously it destroyed the first app's add-ons before checking the next app, so a mismatched `--confirm` left the command half done.

## Apps commands

- `apps:create` now provisions add-ons, config vars, and buildpacks through `@heroku/sdk` (`platform.app.createAndSetup`). Setup runs as a single step, so the previous per-item progress lines (`Adding <addon>... done`, `Setting config vars... done`, `Setting buildpack to <url>... done`) are consolidated into the one `Creating app... done` spinner. The final status line (app name, region, and stack) is unchanged.
- `apps:errors` now queries router and formation error metrics through `@heroku/sdk` (`metrics.routerMetric.errors` / `metrics.formationMetric.errors`); the metrics host is now `api.metrics.heroku.com` (previously `api.metrics.herokai.com`).

## Authorizations commands

- `authorizations`, `authorizations:create`, `authorizations:info`, `authorizations:revoke` (alias `authorizations:destroy`), `authorizations:rotate`, and `authorizations:update` now use the CLI's standard `--json` flag. Setting `HEROKU_CONTENT_TYPE=json` also switches them to JSON output, and errors are printed as a JSON error document.
- `authorizations:revoke`, `authorizations:rotate`, and `authorizations:update` gain `--json`. Each returns the revoked, rotated, or updated authorization as the API returns it. `--json` output includes token values exactly as the API returns them, as `authorizations:create --json` already did; for `authorizations:rotate`, that includes the new token.
- **`-j` short flag removed (breaking)**: `authorizations`, `authorizations:create`, and `authorizations:info` no longer accept `-j`; use `--json`.
- **`authorizations --json` output order changes (breaking)**: `--json` returns the SDK result unchanged, so authorizations are listed in the order the API returns them. Previously the JSON list was sorted by description. The table output is still sorted.
- **`authorizations:create --short --json` is rejected (breaking)**: the two flags can't be combined, and the command fails with `--json=true cannot also be provided when using --short`. Previously `--short` won and only the token was printed. To print only the token, drop `--json`. To read it from the JSON output instead, use `heroku authorizations:create --json | jq -r .access_token.token`. `--short` still prints only the token when `HEROKU_CONTENT_TYPE=json` is set.

## Certs commands

- `certs:add` matches a certificate's names against your app's domains exactly, ignoring case. Previously, when a certificate had a wildcard name, its names also matched domains that merely contained them: a `*.example.com` certificate matched `www.example.com.evil.org`, and a `www.example.com` name on the same certificate matched `shop.www.example.com`. A wildcard still matches one label (`www.example.com`, not `example.com` or `a.b.example.com`). The names come from the certificate file itself, read before upload.
- `certs`, `certs:add`, `certs:generate`, `certs:info`, `certs:remove`, `certs:update`, `certs:auto`, `certs:auto:disable`, `certs:auto:enable`, and `certs:auto:refresh` gain `--json`. Setting `HEROKU_CONTENT_TYPE=json` also switches them to JSON output, and errors are printed as a JSON error document. Each returns the API's records unchanged:
  - `certs` returns the SNI endpoint list in the order the API returns it (`[]` when there are none). The table output is still sorted by name.
  - `certs:info` returns the SNI endpoint. With `--show-domains`, it adds `domain_hostnames`, the hostnames of the endpoint's domains.
  - `certs:add` returns the SNI endpoint. When it associates domains, the endpoint is read again afterwards, so its `domains` list includes them. `certs:update` returns the SNI endpoint; `certs:remove` returns the removed SNI endpoint.
  - `certs:generate` returns `{domain, key, csr}`, or `{domain, key, certificate}` with `--selfsigned`. `key`, `csr`, and `certificate` are the absolute paths of the files it wrote. With `--json`, openssl's own output goes to stderr and the next-step hints aren't printed.
  - `certs:auto` returns `{app, sniEndpoints, domains}`. `domains` lists all of the app's domains, whether or not Automated Certificate Management is enabled.
  - `certs:auto:enable` returns `{app, domains}`. Each domain gains `dns_record_type` (`CNAME` or `ALIAS/ANAME`), the record type its DNS needs; it's `null` for Heroku-managed domains and for hostnames it can't classify.
  - `certs:auto:disable` and `certs:auto:refresh` return the app.
- `certs:add` gains `--domains <hostnames>`, a comma-separated list of the app's domains to associate the certificate with, instead of the prompt. `--domains ''` associates none. Each hostname must be one of the app's domains and covered by the certificate; otherwise the command fails before uploading anything and names the hostnames that don't qualify.
- `certs:auto --wait` now fails (non-zero exit) when waiting for the certificates fails. Previously it printed `!` and continued, exiting 0.
- `certs:remove`, `certs:update`, and `certs:auto:disable` list `--confirm` in their help. The flag was already accepted but hidden.
- `certs:generate` prints its next-step hints through the CLI's logger instead of writing to stderr directly. Without `--json`, they still appear on stderr.
- `certs:info`, `certs:remove`, and `certs:update` select the certificate differently:
  - `--endpoint <hostname>` selects the certificate that the app's domain `<hostname>` is associated with.
  - `--name` and `--endpoint` can't be used together.
  - The errors name what didn't match:
    - `<hostname> isn't a domain on <app>.`
    - `<hostname> on <app> isn't associated with an SSL certificate.`
    - `Couldn't find an SSL certificate named <name> on <app>.`
    - `<app> has no SSL certificates.`
  - When the app has several certificates and neither flag is given, the error lists them: `<app> has <n> SSL certificates (<names>). Pass --name to select one.`
- `certs:update` reads the certificate and key files before it looks up the certificate, so a missing file fails before any API request.
- `certs:info`'s progress message no longer names the certificate (`Fetching SSL certificate info for <app>`).
- `certs:generate` checks the domain and the output files before it does anything:
  - It rejects a domain that contains `/` or `\`, or starts with `-`.
  - It refuses to overwrite an existing key, CSR, or certificate file. The new `--force` flag overwrites them.
  - It makes the key file readable only by its owner (mode 0600). LibreSSL, macOS's built-in `openssl`, otherwise leaves it readable by everyone.
- If `certs:add` uploads the certificate but associating domains fails, the error names the uploaded certificate and the `certs:remove` command that removes it.
- `certs:add` fails before uploading anything when the certificate file isn't a PEM certificate: `Couldn't read the certificate: expected a PEM-encoded certificate chain. Nothing was uploaded.`
- `certs:add` with `--domains` waits only for the named domains to be ready, not for every pending domain on the app, and `--domains ''` doesn't wait at all.
- With `--json`, the certs commands never prompt:
  - `certs:remove`, `certs:update`, and `certs:auto:disable` require `--confirm <app>`. Without it they fail with `To proceed, re-run this command with --confirm <app>.`
  - `certs:generate` requires `--now`, `--subject`, or at least one of `--owner`, `--country`, `--area`, or `--city`.
  - `certs:add` requires `--domains` when the certificate covers any of the app's domains. Without it, the command fails before uploading anything, with `This certificate covers <hostnames> on <app>. Pass --domains with the hostnames to associate, or --domains '' to associate none. ...`.

## Config commands

- `config`, `config:get`, `config:set` (hidden alias `config:add`), and `config:unset` (alias `config:remove`) now use the CLI's standard `--json` flag. Setting `HEROKU_CONTENT_TYPE=json` also switches them to JSON output, and errors are printed as a JSON error document. `--json` output includes config var values, which are often secrets, exactly as the API returns them:
  - `config` returns the app's config vars as a `{KEY: value}` object, as before (`{}` when there are none).
  - `config:get` returns the requested config vars as a `{KEY: value}` object. Keys that aren't set are left out, and empty values are kept.
  - `config:set` and `config:unset` return `{configVar, release?}`. `configVar` is every config var on the app after the update, including ones the command didn't touch, so with `HEROKU_CONTENT_TYPE=json` set, `heroku config:set GIT_SHA=$SHA` prints all of the app's config vars. `release` is the release the update created. It's left out when the update created none, such as setting a var to the value it already has, or when the release couldn't be read.
- **`HEROKU_CONTENT_TYPE=json` changes plain `config:get KEY` (breaking)**: with the variable set, `heroku config:get KEY` prints `{"KEY": "value"}` instead of the raw value, so `X=$(heroku config:get KEY)` captures JSON. Use `heroku config:get KEY --json | jq -r .KEY`, or unset the variable for that command.
- **`config:set` and `config:unset` output changes (breaking)**: they show what changed, as diff lines under a header naming the release before the update and the one it created: `- KEY=old` in red, `+ KEY=new` in green, and `  KEY=value` for a key `config:set` left unchanged. Values are quoted as `config --shell` quotes them, so a multi-line value prints on one line. Previously `config:set` printed `KEY: value` lines for the keys it set, and `config:unset` printed nothing after the spinner; both now print the previous values of the keys they're given, and `config:unset` prints the values it removed. To read the previous values, the commands read the app's config vars and its newest release before updating.
  - A closing line says when the new values take effect: `Running dynos keep the v<N-1> values until they restart on v<N>, which happens automatically.` While the release phase is still running it says `v<N>'s release phase is still running. Running dynos keep the v<N-1> values until it succeeds and they restart on v<N>.`, and if the release phase has already failed, `v<N>'s release phase failed, so running dynos keep the v<N-1> values.` The help for `config`, `config:set`, and `config:unset` explains the same thing.
  - The spinner reads `Setting <KEYS> on <app>` (or `Unsetting <KEYS> on <app>`) instead of `... and restarting <app>`, because the command returns before the dynos restart.
  - When an update changes nothing, such as setting a var to the value it already has or unsetting one that isn't set, the platform creates no release. The spinner ends with `done, no changes (still v<N>)` and the command prints `No changes to <KEYS>, so no new release was created.` Previously the spinner reported the app's latest release as if the update had created it.
  - If the release can't be read after the update, the command still succeeds: the spinner ends with `done` and the header leaves out the version. Previously the command failed even though the config vars had been updated.
- **`-j` short flag removed (breaking)**: `config` and `config:get` no longer accept `-j`; use `--json`.
- **`config:get --json` output changes (breaking)**: it returns a single `{KEY: value}` object for any number of keys. Previously it returned `{"key": "KEY", "value": "value"}` for one key and an array of those for several, with `"value": null` for a key that wasn't set. For one key, use `heroku config:get KEY --json | jq -r .KEY`; a key that isn't set is now absent, so `jq` prints `null` as before.
- **`--shell` with `--json` is rejected (breaking)**: on `config` and `config:get`, the two flags can't be combined, and the command fails with `--json=true cannot also be provided when using --shell`. Previously `config` printed shell lines and `config:get` printed JSON. `--shell` still prints shell lines when `HEROKU_CONTENT_TYPE=json` is set, so `heroku config --shell > .env` keeps working.
- `config:get`, `config:set`, and `config:unset` reject `--json=<value>` (and `config:get` rejects `--shell=<value>`) with `--json doesn't take a value. Use --json on its own.` Because these commands take any number of keys, the value would otherwise be read as one: `config:unset FOO --json=true` would also have unset a var named `true`.
- `config:get` prints an empty line for a key named after a built-in JavaScript object property, such as `constructor`, when it isn't set. Previously it printed `[Function: Object]`.
- `config:unset` names each key once in its spinner when a key is given twice.
- `config`, `config:set`, and `config:unset` escape control characters in the values they show, so a value can't move the cursor, clear the screen, or recolor the terminal. Escape characters, carriage returns, other C0 and C1 control characters, DEL, and Unicode bidirectional overrides print as `\uXXXX`. Tabs and newlines are unchanged. `config:get`, `--shell`, and `--json` still print values exactly as they're set.
- `config --shell` and `config:get --shell` warn on stderr when a config var name isn't a valid shell variable name. The platform also allows `-`, `.`, `:`, `[` and `]` in names, and names that start with a digit, and a shell can't set those with `eval` or `source`. The lines are still printed, because `.env` loaders accept those names. The help for `config` describes using `--shell` output as a `.env` file or with `eval`.

## Data commands
- `data:pg:credentials:url` error messages ("no active credentials", "credential isn't active", "Essential-tier databases don't support named credentials") are now plain text. Previously the app/database name and credential name in these messages were colorized (`color.datastore`, `color.name`) with a `⛁` icon on the database name; the SDK throws plain, uncolored `Error`s instead.
- `data:pg:credentials:destroy`'s "you must detach the credential" error is now plain text. Previously the credential name and app name(s) in this message were colorized (`color.name`, `color.app`); the SDK throws a plain, uncolored `Error` instead.

## Keys commands

- `keys:remove`'s "key not found" error is now plain text. Previously the key argument and the list of existing keys' comments were colorized (`color.failure`, `color.info`); the SDK's `removeByComment` throws a plain, uncolored `Error` instead. The message wording itself (`SSH Key <key> not found.\nFound keys: <list>.`) and the "No SSH keys on account" error are unchanged.

## Ps commands

- `ps:type` (aliases `ps:resize`, `dyno:resize`) now reads and resizes the dyno formation through `@heroku/sdk` (`platform.formation.list`, `platform.dyno.scale`) and detects shielded spaces via `platform.app.isShielded` instead of raw `this.heroku.*` calls. These requests previously sent no explicit `Accept` header (`application/vnd.heroku+json; version=3`) and now default to `application/vnd.heroku+json; version=3.sdk`; the schemas are byte-identical, so the rendered tables and the Eco cost message are unchanged.
- `ps:wait` now polls for dyno convergence through `@heroku/sdk` (`platform.dyno.waitForRelease`) instead of a CLI-side loop over raw `this.heroku.*` calls. The target-release lookup and dyno polling previously sent no explicit `Accept` header (`application/vnd.heroku+json; version=3`) and now default to `application/vnd.heroku+json; version=3.sdk`; the schemas are byte-identical, so the progress fraction (`${done} / ${total}`), the `, done` suffix, and the no-releases warning are unchanged.
- `ps:autoscale:enable` and `ps:autoscale:disable` now make API calls through `@heroku/sdk` (`platform.app.info`, `platform.formation.list`, and the new `metrics.formationMonitor.{list,create,update}` client for `api.metrics.heroku.com`) instead of raw `this.heroku.*` calls. `ps:autoscale:disable`'s app lookup previously sent no explicit `Accept` header (`application/vnd.heroku+json; version=3`) and now defaults to `application/vnd.heroku+json; version=3.sdk` (`ps:autoscale:enable`'s app/formation lookups already sent `version=3.sdk`); the schemas are byte-identical, so behavior and output are unchanged.

## Pg commands

- `pg:backups:unschedule` now names the `DATABASE` argument, or the auto-selected schedule name, in the “no daily backups found” error instead of the add-on resource name.
- `pg:backups:schedule` now names the `DATABASE` argument, or `DATABASE_URL` when that argument is omitted, in the "not yet provisioned" error instead of the add-on resource name. The scheduling spinner still shows that add-on name when `database.describe` returns `name`; if `name` is absent it falls back to the `DATABASE` argument, then `DATABASE_URL`.
- `pg:backups:capture` now names the `DATABASE` argument, or `DATABASE_URL` when that argument is omitted, in the "not yet provisioned" error instead of the add-on resource name. The backup spinner still shows the resolved add-on name, since `captureAndWait` resolves it independently.
- `pg:links`, `pg:links:create`, `pg:links:destroy`, and `pg:connection-pooling:attach` now resolve databases through `@heroku/sdk`, so their not-found errors use the SDK's wording. For example, `Unknown database: FOO on <app>. Valid options are: …` (previously `Unknown database: FOO. Valid options are: …`) and `<app> has no heroku-postgresql databases` (previously `<app> has no databases`).
- `pg:links:create` now links a remote add-on that belongs to a different app when you pass its add-on name. Previously the CLI's fallback to a global add-on lookup never ran, so the command failed with `Couldn't find that add on.` A not-found error for the app itself still fails without retrying.
- `pg:links:create` now accepts only Heroku Postgres remotes, matching what Heroku Data Links supports, and fails before calling the API with `<remote> isn't a Heroku Postgres add-on, so it can't be linked. Data Links only connect Heroku Postgres databases.` (previously `Remote database must be heroku-redis or heroku-postgresql`). Previously it also accepted Heroku Key-Value Store (`heroku-redis`) remotes, which the Data Links API then rejected with a 404, and it accepted any plan whose name merely started with `heroku-redis` or `heroku-postgresql`. The remote's add-on service must now be exactly `heroku-postgresql` (or the `HEROKU_POSTGRESQL_ADDON_NAME` override).
- `pg:connection-pooling:attach` now prints `done` without a release version when the newest release can't be read, or the app has no releases, after the pool is attached. Previously the command failed even though the attachment had been created.
- `pg:settings` and every `pg:settings:*` command now resolve databases through `@heroku/sdk`, so their not-found errors use the SDK's wording (see Resolver changes).
- `pg:settings:*` commands now check `VALUE` before resolving the database. An invalid value (for example `pg:settings:log-lock-waits DATABASE maybe`) fails with the same `Invalid value` error, but no longer resolves the database first. So when both the database and the value are wrong, the value error is the one shown.
- `pg:settings:*` commands now fail with `UnknownDatabaseSettingError: <setting> isn't a setting available on <database>.` when the database doesn't report that setting. Previously they crashed with `Cannot read properties of undefined (reading 'value')`. When setting a value, a response that doesn't include the setting now fails with `UnknownDatabaseSettingError: The update to <setting> was sent to <database>, but the response didn't include <setting>, so the change couldn't be confirmed.` The update may still have been applied; run the command without `VALUE` to check.
- `pg:settings` and every `pg:settings:*` command now reject Advanced-tier databases before calling the Data API, with `You can't perform this operation on Advanced-tier databases.` and a pointer to `heroku data:pg:settings <database> --app <app>`, which manages Advanced-tier settings. These commands never worked on Advanced-tier databases: previously the Data API rejected the request with `You can't use this feature on advanced databases.`
- `pg:settings:log-min-duration-statement` now accepts only a whole number of milliseconds (including `0` and `-1`) and otherwise fails with `Invalid value. Valid options are: a whole number`. Previously `abc` was sent to the API as `null`, and values such as `1.5` or `10ms` were silently truncated to `1` or `10`.
- After destructive confirmation, `pg:copy` warns before copying starts that additional credentials and data won't be copied; if credential lookup fails, it displays a sanitized warning.
- `pg:promote` now passes `--force` through to the SDK readiness check. Without `--force`, a database that is not ready is rejected before any attachment mutation; previously the CLI could create a backup alias before rejecting it.
- `pg:promote` reports attachment and pooler progress as each operation completes and shows release-phase polling while it runs. The follower/read-only warning is displayed before release-phase polling when the promoted database is a follower.
- `pg:promote` reports the app name and directs you to check the Attach DATABASE release if it can't check release phase status.

## Regions commands

- `regions` now uses the CLI's standard `--json` flag, so `HEROKU_CONTENT_TYPE=json` also switches it to JSON output and errors are rendered as a JSON error document.
- **`regions --json` output order changes (breaking)**: `--json` returns the SDK result unchanged, so regions are listed in the order the API returns them. Previously the JSON list was sorted (common runtime regions first, then by name). The table output is still sorted. `--common` and `--private` still select regions, and each region's fields are unchanged.

## Run commands

- `run`, `run:detached`, and `run:inside` now create dynos through `@heroku/sdk` (`platform.dyno.run`) instead of raw API calls.
- Release-conflict (`409`) retries during one-off dyno creation are now handled by the SDK; the CLI no longer runs its own retry loop.

## Review Apps commands

- `reviewapps:enable` and `reviewapps:disable` now fall back to the pipeline repository service when the repositories API account feature is disabled, instead of continuing without a repository name.

## Spaces commands

- `spaces:vpn:wait` no longer shows `VPN has been allocated.` when the status is already `active`. Instead it immediately shows `Waiting for VPN Connection ${name} to allocate... done`
- `spaces:vpn:wait` now has three dots (`.`) instead of six in `Waiting for VPN Connection ${name} to allocate... done`
- `spaces:create`, `spaces:destroy`, `spaces:hosts`, `spaces:info`, `spaces:rename`, `spaces:topology`, and `spaces:transfer` now make API calls through `@heroku/sdk`'s `platform` client instead of raw `this.heroku.*` calls. Calls that previously sent no explicit `Accept` header (`spaces:destroy`, `spaces:rename`, `spaces:topology`, `spaces:transfer`, and the app lookups made by `spaces:topology`) now default to `application/vnd.heroku+json; version=3.sdk` (previously `application/vnd.heroku+json; version=3`). `spaces:hosts` drops its explicit `version=3.dogwood` override in favor of the SDK's default `version=3.sdk`; the two variants' schemas are byte-identical, so there is no user-visible output change. `spaces:info` now drops its explicit `version=3.fir` header in favor of the SDK's default `version=3.sdk`; the human-readable table output is unchanged (Generation renders identically via the polymorphic `getGeneration`), but **`spaces:info --json` output shape changes (breaking)**: `generation` becomes a string (previously an object `{id, name}`); the object form is preserved under a new `generation_object` key, so consumers that need the id can read `generation_object.id`/`generation_object.name`; and additional fields (`channel_name`, `features`, `supported_features`, `eks_version`) may appear. No field is removed.
- `spaces:transfer` now surfaces API error messages via the SDK's error shape (`error.message`) instead of destructuring `error.body.message`. Behavior is unchanged when the API returns a JSON error body with a `message` field; errors without one now fall back to a generic message instead of throwing an unhandled `TypeError`.
