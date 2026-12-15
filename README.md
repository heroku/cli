<div align="center">
  <img src="assets/Heroku-Logo-Mark-Light-RGB.svg" alt="Heroku logo" width="100">
  <p>&nbsp;</p>

  [![Node CI Suite](https://github.com/heroku/cli/actions/workflows/ci.yml/badge.svg)](https://github.com/heroku/cli/actions/workflows/ci.yml)
  [![npm](https://img.shields.io/npm/v/heroku.svg)](https://www.npmjs.com/package/heroku)
  [![ISC License](https://img.shields.io/github/license/heroku/cli.svg)](https://github.com/heroku/cli/blob/main/LICENSE)
</div>

Overview
========

The Heroku CLI is a command-line interface for managing Heroku applications and services. Built with Node.js and [oclif](https://oclif.io), it provides an extensible architecture for interacting with the Heroku platform.

For more about Heroku see <https://www.heroku.com/home>

To get started see <https://devcenter.heroku.com/start>

Key features of the CLI include:

- **App management** - Deploy, scale, and monitor your applications
- **Heroku Postgres database management** - Backup, restore, and manage Heroku Postgres databases
- **Heroku CI/CD pipelines** - Run automated tests and manage review apps for streamlined deployment workflows
- **Add-ons marketplace** - Provision and manage tools and services to extend your application
- **SSL certificates and domains** - Configure custom domains and automatically manage SSL/TLS certificates
- **Team collaboration** - Manage organization and team access with granular permissions
- **Private Spaces** - Deploy applications in network-isolated environments with VPN support
- **Logs and monitoring** - Stream application logs and forward them to external services
- **Plugin ecosystem** - Extend functionality with community and custom plugins

For more on developing plugins, read [Developing CLI Plugins](https://devcenter.heroku.com/articles/developing-cli-plugins)

Issues
======

For problems directly related to the CLI, [add an issue on GitHub](https://github.com/heroku/cli/issues/new).

For other issues, [submit a support ticket](https://help.heroku.com/).

Telemetry
=========

The CLI sends usage and error data to Heroku to help us find bugs and improve the CLI. It sends this data from a separate background process, which adds little time to your commands and is designed not to make them fail.

What it sends:

- **Usage analytics** (Heroku's own analytics, called Herokulytics): the command name, the plugin and version that provided it, the CLI version, your OS and shell, whether you used shell completion, and a random install ID. The request's user agent also gives your CPU architecture and Node.js version.
- **Performance data** (OpenTelemetry traces, which Heroku forwards to Honeycomb): the command name, how long it and its startup steps took, its exit code and how it ended, the CLI version, your OS and whether it ran in a terminal. When a command fails, also the error's name, code, message and stack trace, and any HTTP status and API error ID.
- **Error reports** (Sentry): for unexpected errors, the error message and stack trace, including a few lines of the CLI's own source code around each frame. Sentry's Node.js SDK also adds details about the machine: the Node.js version, the OS name, version and kernel, the CPU model, count, speed and architecture, total and free memory, boot time, locale and time zone.

When you're logged in, usage analytics and performance data go with your Heroku API token, so they're tied to your account, and the install ID is too. Like any request, all three show your IP address.

The CLI doesn't send your command's arguments or flag values. An error message can still contain text you typed or text the API returned, such as an app name, a mistyped command or a file name. The CLI removes credentials and your home directory path from error data by matching known patterns. This is best effort, and can miss a secret in an unusual format.

On Windows, telemetry is currently off unless `ENABLE_WINDOWS_TELEMETRY=true` is set.

### Turning telemetry off

Either of these turns off all three kinds of telemetry:

- Set `DISABLE_TELEMETRY` to `1`, `true` or `yes` (any case).
- Set `DO_NOT_TRACK` to `1`, `true` or `yes`, the [cross-tool convention](https://consoledonottrack.com/).

| Shell | For this session | For good |
| --- | --- | --- |
| bash, zsh | `export DISABLE_TELEMETRY=true` | Add the same line to `~/.zshrc`, `~/.bashrc` or, for bash on macOS, `~/.bash_profile` |
| PowerShell | `$env:DISABLE_TELEMETRY='true'` | `setx DISABLE_TELEMETRY true` (applies to new terminals) |
| Command Prompt | `set DISABLE_TELEMETRY=true` | `setx DISABLE_TELEMETRY true` (applies to new terminals) |

These work the same way in CI: set `DISABLE_TELEMETRY` or `DO_NOT_TRACK` in your pipeline's environment. Running in CI doesn't turn telemetry off on its own.

To turn off only usage analytics, set `HEROKU_SKIP_ANALYTICS=1`, or set `"skipAnalytics": true` (the boolean, not the string `"true"`) in the CLI's `config.json`. The file is at `~/.local/share/heroku/config.json` on macOS and Linux (`$XDG_DATA_HOME/heroku/config.json` if that's set, or `$HEROKU_DATA_DIR/config.json`), and `%LOCALAPPDATA%\heroku\config.json` on Windows. Save it as UTF-8. Performance data and error reports still go out.

### Checking what it sends

Run a command with the `DEBUG` environment variable set to `heroku:analytics*`:

| Shell | Command |
| --- | --- |
| bash, zsh | `DEBUG='heroku:analytics*' heroku apps` |
| PowerShell | `$env:DEBUG='heroku:analytics*'; heroku apps; Remove-Item Env:DEBUG` |
| Command Prompt | `set DEBUG=heroku:analytics*` then `heroku apps`, then `set DEBUG=` |

The CLI prints whether telemetry is on and, if not, why. With `DEBUG` set, the background process also writes a summary of what it sends to `telemetry-worker.log` in the CLI's cache directory. That's `~/Library/Caches/heroku` on macOS, `~/.cache/heroku` on Linux (or `$XDG_CACHE_HOME/heroku`) and `%LOCALAPPDATA%\heroku` on Windows, or `$HEROKU_CACHE_DIR` if you've set it. Without `DEBUG`, it writes nothing.

### Network access

If you allow outbound traffic by host, telemetry uses:

- `backboard.heroku.com`, for usage analytics and performance data
- `o4508609692368896.ingest.us.sentry.io`, for error reports

The CLI works normally if these hosts are blocked; only the telemetry is lost.

[Contributors](https://github.com/heroku/cli/contributors)

<!-- commands -->
# Command Topics

* [`heroku access`](docs/access.md) - manage user access to apps
* [`heroku accounts`](docs/accounts.md) - list the Heroku accounts in your cache
* [`heroku addons`](docs/addons.md) - tools and services for developing, extending, and operating your app
* [`heroku apps`](docs/apps.md) - manage apps on Heroku
* [`heroku auth`](docs/auth.md) - manage authentication for your Heroku account
* [`heroku authorizations`](docs/authorizations.md) - OAuth authorizations
* [`heroku autocomplete`](docs/autocomplete.md) - display autocomplete installation instructions
* [`heroku buildpacks`](docs/buildpacks.md) - scripts used to compile apps
* [`heroku certs`](docs/certs.md) - SSL certificates
* [`heroku ci`](docs/ci.md) - test runner for Heroku Pipelines
* [`heroku clients`](docs/clients.md) - OAuth clients on the platform
* [`heroku config`](docs/config.md) - environment variables of apps
* [`heroku container`](docs/container.md) - deploy your Docker-based app to Heroku
* [`heroku data`](docs/data.md) - list maintenances for an app's data addons
* [`heroku domains`](docs/domains.md) - custom domains for apps
* [`heroku drains`](docs/drains.md) - forward logs to syslog or HTTPS
* [`heroku features`](docs/features.md) - add/remove app features
* [`heroku git`](docs/git.md) - set git remote and clone Heroku repository
* [`heroku help`](docs/help.md) - Display help for heroku.
* [`heroku keys`](docs/keys.md) - add/remove account ssh keys
* [`heroku labs`](docs/labs.md) - add/remove experimental features
* [`heroku local`](docs/local.md) - run Heroku app locally
* [`heroku logs`](docs/logs.md) - display recent log output
* [`heroku maintenance`](docs/maintenance.md) - enable/disable access to app
* [`heroku mcp`](docs/mcp.md) - starts the Heroku platform MCP server in stdio mode
* [`heroku members`](docs/members.md) - manage organization members
* [`heroku notifications`](docs/notifications.md) - display notifications
* [`heroku orgs`](docs/orgs.md) - manage organizations
* [`heroku pg`](docs/pg.md) - manage postgresql databases
* [`heroku pipelines`](docs/pipelines.md) - manage pipelines
* [`heroku plugins`](docs/plugins.md) - List installed plugins.
* [`heroku ps`](docs/ps.md) - manage app dynos
* [`heroku redis`](docs/redis.md) - manage heroku redis instances
* [`heroku regions`](docs/regions.md) - list available regions for deployment
* [`heroku releases`](docs/releases.md) - display the releases for an app
* [`heroku repl`](docs/repl.md) - enter an interactive REPL session to run Heroku CLI commands
* [`heroku reviewapps`](docs/reviewapps.md) - manage reviewapps in pipelines
* [`heroku run`](docs/run.md) - run a one-off process inside a Heroku dyno
* [`heroku search`](docs/search.md) - Search for a command.
* [`heroku sessions`](docs/sessions.md) - OAuth sessions
* [`heroku spaces`](docs/spaces.md) - list available spaces
* [`heroku status`](docs/status.md) - display current status of the Heroku platform
* [`heroku teams`](docs/teams.md) - manage teams
* [`heroku telemetry`](docs/telemetry.md) - list telemetry drains
* [`heroku update`](docs/update.md) - update the Heroku CLI
* [`heroku usage`](docs/usage.md) - list usage for metered add-ons attached to an app or apps within a team
* [`heroku version`](docs/version.md) - display changelog information for a specific CLI version
* [`heroku webhooks`](docs/webhooks.md) - list webhooks on an app

<!-- commandsstop -->

Developing
==========


After cloning the repo
1. Run `npm install` to install dependencies
2. Run `npm run build` to build the CLI. This will need to be re-run any time you make changes and want to test them locally.

To execute Heroku CLI commands locally, use `./bin/run <command>`. For example, to run the `heroku apps` command with your local code, run `./bin/run apps` from the root directory.

Testing
=======

Run all tests with `npm test`.

## Debugging

Using WebStorm (from JetBrains / IntelliJ), you can run/debug an individual test case.

- Create a new run/debug configuration
- Select the 'Mocha' type

Contributing
=========

Please review our [Contributing guidelines](./CONTRIBUTING.md) as well as our [PR template](./.github/PULL_REQUEST_TEMPLATE.md).
