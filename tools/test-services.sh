#!/usr/bin/env bash
# Usage: eval "$(tools/test-services.sh up)" | tools/test-services.sh down
# Starts the disposable PostgreSQL, PgBouncer and Valkey that Tadoku API tests need, on random loopback ports,
# with the images CI pins in .github/workflows/build-bazel.yaml, and prints the TADOKU_TEST_* exports.
# Then run the tests, for example:
#   bazel test //services/tadoku-api/... --test_output=errors
#   bazel test //services/tadoku-api/e2e:e2e_test --test_filter=TestAuthentication
# Each up publishes new ports, so Bazel reruns the tests that read the TADOKU_TEST_* URLs.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
name=tadoku-test-$(printf '%s' "$root" | sha256sum | cut -c1-10)
image() { grep -oE "image: $1@sha256:[0-9a-f]+" "$root/.github/workflows/build-bazel.yaml" | cut -d' ' -f2; }
port() { docker port "$1" "$2" | head -n1 | cut -d: -f2; }

ready() {
  for _ in $(seq 60); do
    docker exec "$@" >/dev/null 2>&1 && return
    sleep 1
  done
  echo "$1 did not become ready" >&2
  return 1
}

down() {
  docker rm -f "$name-pgbouncer" "$name-postgres" "$name-valkey" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}

up() {
  down
  trap 'down; exit 1' ERR
  docker network create "$name" >/dev/null
  docker run -d --name "$name-postgres" --network "$name" -p 127.0.0.1::5432 \
    -e POSTGRES_PASSWORD=postgres "$(image 'postgres:[^@]+')" \
    -c fsync=off -c full_page_writes=off -c synchronous_commit=off -c max_connections=400 >/dev/null
  docker run -d --name "$name-valkey" -p 127.0.0.1::6379 "$(image 'valkey/valkey:9')" >/dev/null
  ready "$name-postgres" pg_isready -h 127.0.0.1 -U postgres
  docker run -d --name "$name-pgbouncer" --network "$name" -p 127.0.0.1::6432 \
    -e DB_HOST="$name-postgres" -e DB_PORT=5432 -e DB_USER=postgres -e DB_PASSWORD=postgres \
    -e AUTH_TYPE=scram-sha-256 -e POOL_MODE=transaction -e LISTEN_PORT=6432 -e MAX_CLIENT_CONN=1000 \
    -e DEFAULT_POOL_SIZE=5 -e MAX_PREPARED_STATEMENTS=200 "$(image 'edoburu/pgbouncer:[^@]+')" >/dev/null
  ready "$name-pgbouncer" pg_isready -h 127.0.0.1 -p 6432 -U postgres
  echo "export TADOKU_TEST_POSTGRES_URL='postgres://postgres:postgres@127.0.0.1:$(port "$name-postgres" 5432)/postgres?sslmode=disable'"
  echo "export TADOKU_TEST_PGBOUNCER_URL='postgres://postgres:postgres@127.0.0.1:$(port "$name-pgbouncer" 6432)/postgres?sslmode=disable'"
  echo "export TADOKU_TEST_VALKEY_URL='redis://127.0.0.1:$(port "$name-valkey" 6379)'"
}

case ${1:-} in
  up) up ;;
  down) down ;;
  -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0" ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
