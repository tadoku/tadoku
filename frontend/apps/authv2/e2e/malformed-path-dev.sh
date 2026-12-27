#!/usr/bin/env bash
# Runs malformed-path.spec.ts against an Authv2 development server that it starts on a free port.
set -euo pipefail
cd "$(dirname "$0")"

port=$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })')
report=$(mktemp)
HOST=127.0.0.1 PORT=$port pnpm --filter authv2 exec vite &
server=$!
trap 'kill "$server"; wait "$server" || true; rm -f "$report"' EXIT
curl -fsS --retry 30 --retry-delay 1 --retry-connrefused -o /dev/null "http://127.0.0.1:$port/healthz"
AUTHV2_BASE_URL=http://127.0.0.1:$port PLAYWRIGHT_JSON_OUTPUT_FILE=$report \
  pnpm --filter authv2 exec playwright test --forbid-only --reporter=list,json e2e/malformed-path.spec.ts
jq -e '(.suites | length) == 1 and .stats.expected > 0 and .stats.skipped == 0' "$report" >/dev/null
