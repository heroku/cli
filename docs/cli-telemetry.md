Heroku CLI telemetry
====================

The CLI sends usage and error data to Heroku to help us find bugs and improve the CLI. It sends this data from a separate background process, which adds little time to your commands and is designed not to make them fail.

This page is about the data the CLI sends about itself. For telemetry drains, which send your apps' and spaces' telemetry to your own backend, see the [`heroku telemetry`](telemetry.md) commands.

## What it sends

- **Usage analytics** (Heroku's own analytics, called Herokulytics): the command name, the plugin and version that provided it, the CLI version, your OS and shell, whether you used shell completion, and a random install ID. The request's user agent also gives your CPU architecture and Node.js version.
- **Performance data** (OpenTelemetry traces, which Heroku forwards to Honeycomb): the command name, how long it and its startup steps took, its exit code and how it ended, the CLI version, your OS and whether it ran in a terminal. When a command fails, also the error's name, code, message and stack trace, and any HTTP status and API error ID.
- **Error reports** (Sentry): for unexpected errors, the error message and stack trace, including a few lines of the CLI's own source code around each frame. Sentry's Node.js SDK also adds details about the machine: the Node.js version, the OS name, version and kernel, the CPU model, count, speed and architecture, total and free memory, boot time, locale and time zone.

When you're logged in, usage analytics and performance data go with your Heroku API token, so they're tied to your account, and the install ID is too. Like any request, all three show your IP address.

The CLI doesn't send your command's arguments or flag values. An error message can still contain text you typed or text the API returned, such as an app name, a mistyped command or a file name. The CLI removes credentials and your home directory path from error data by matching known patterns. This is best effort, and can miss a secret in an unusual format.

## Turning telemetry off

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

## Checking what it sends

Run a command with the `DEBUG` environment variable set to `heroku:analytics*`:

| Shell | Command |
| --- | --- |
| bash, zsh | `DEBUG='heroku:analytics*' heroku apps` |
| PowerShell | `$env:DEBUG='heroku:analytics*'; heroku apps; Remove-Item Env:DEBUG` |
| Command Prompt | `set DEBUG=heroku:analytics*` then `heroku apps`, then `set DEBUG=` |

The CLI prints whether telemetry is on and, if not, why. With `DEBUG` set, the background process also writes a summary of what it sends to `telemetry-worker.log` in the CLI's cache directory. That's `~/Library/Caches/heroku` on macOS, `~/.cache/heroku` on Linux (or `$XDG_CACHE_HOME/heroku`) and `%LOCALAPPDATA%\heroku` on Windows, or `$HEROKU_CACHE_DIR` if you've set it. Without `DEBUG`, it writes nothing.

## Network access

If you allow outbound traffic by host, telemetry uses:

- `backboard.heroku.com`, for usage analytics and performance data
- `o4508609692368896.ingest.us.sentry.io`, for error reports

The CLI works normally if these hosts are blocked; only the telemetry is lost.
