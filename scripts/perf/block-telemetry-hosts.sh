#!/usr/bin/env bash
# Points the CLI's telemetry collectors at 127.0.0.1 in the runner's hosts
# file, so a timing run can't send anything to them, whichever build it
# times. Herokulytics already goes to the timing script's local sink; this
# also covers OTel (production and staging) and Sentry, whose URLs are
# built into the CLI. Fails if any of them still resolves elsewhere.
#
# CI only: it edits the system hosts file (with sudo on Linux).

# cspell:ignore herokudev flushdns

set -euo pipefail

hosts=(
  backboard.heroku.com
  backboard.staging.herokudev.com
  o4508609692368896.ingest.us.sentry.io
)

case "$(uname -s)" in
  Linux) file=/etc/hosts; as_root=(sudo) ;;
  MINGW* | MSYS* | CYGWIN*) file=/c/Windows/System32/drivers/etc/hosts; as_root=() ;;
  *) echo "::error::block-telemetry-hosts.sh supports Linux and Windows runners only"; exit 1 ;;
esac

# Start on a new line if the file doesn't end with one, or the first entry
# would join its last line. Skip hosts already blocked, so it can run twice.
if [ -n "$(tail -c 1 "$file")" ]; then echo | "${as_root[@]}" tee -a "$file" > /dev/null; fi
for host in "${hosts[@]}"; do
  if grep -qE "^127\.0\.0\.1[[:space:]]+${host//./\\.}([[:space:]]|$)" "$file"; then continue; fi
  printf '127.0.0.1 %s\n' "$host" | "${as_root[@]}" tee -a "$file" > /dev/null
done

if [ "${#as_root[@]}" -eq 0 ]; then ipconfig //flushdns > /dev/null || true; fi

node --input-type=module - "${hosts[@]}" <<'JS'
import {lookup} from 'node:dns/promises'

let ok = true
for (const host of process.argv.slice(2)) {
  const addresses = (await lookup(host, {all: true})).map(a => a.address)
  const blocked = addresses.length > 0 && addresses.every(a => a === '127.0.0.1' || a === '::1')
  console.log(`${host} -> ${addresses.join(', ')}${blocked ? '' : '  NOT BLOCKED'}`)
  if (!blocked) ok = false
}

if (!ok) {
  console.log('::error::A telemetry host still resolves to a live address')
  process.exitCode = 1
}
JS
