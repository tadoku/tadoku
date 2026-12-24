#!/usr/bin/env bash
# Usage: eval "$(tools/test-services.sh up)" | tools/test-services.sh down
# Starts the disposable PostgreSQL, PgBouncer and Valkey that Tadoku API tests need, with the images CI pins in
# .github/workflows/build-bazel.yaml, and prints the TADOKU_TEST_* exports. Each worktree keeps its own loopback
# ports; a container whose port is taken gets a random one.
# Then run the tests, for example:
#   bazel test //services/tadoku-api/... --test_output=errors
#   bazel test //services/tadoku-api/e2e:e2e_test --test_filter=TestAuthentication
# Bazel reuses their results until the code, a port or TADOKU_LOCAL_TEST_SERVICES changes. That variable is a
# hash of the images and this script.
set -Eeuo pipefail

root=$(git rev-parse --show-toplevel)
name=tadoku-test-$(printf '%s' "$root" | sha256sum | cut -c1-10)
image() { grep -oE "image: $1@sha256:[0-9a-f]+" "$root/.github/workflows/build-bazel.yaml" | cut -d' ' -f2; }
ports=$((20000 + 3 * (0x$(printf '%s' "$root" | sha256sum | cut -c1-7) % 4000)))
# start <container> <offset in this worktree's ports> <container port> <docker run arguments...>
start() {
  local container=$1 host=$((ports + $2)) port=$3
  shift 3
  docker run -d --name "$container" -p "127.0.0.1:$host:$port" "$@" >/dev/null && return
  echo "$container did not start on port $host; trying a random one, which makes Bazel rerun its tests" >&2
  docker rm -f "$container" >/dev/null 2>&1 || true
  docker run -d --name "$container" -p "127.0.0.1::$port" "$@" >/dev/null
}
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
  # On tmpfs, as in CI: on a disk that Bazel keeps busy, dropping one schema can take over 5 seconds.
  start "$name-postgres" 0 5432 --network "$name" --mount type=tmpfs,destination=/var/lib/postgresql \
    -e POSTGRES_PASSWORD=postgres "$(image 'postgres:[^@]+')" \
    -c fsync=off -c full_page_writes=off -c synchronous_commit=off -c max_connections=400
  start "$name-valkey" 1 6379 "$(image 'valkey/valkey:9')"
  ready "$name-postgres" pg_isready -h 127.0.0.1 -U postgres
  start "$name-pgbouncer" 2 6432 --network "$name" \
    -e DB_HOST="$name-postgres" -e DB_PORT=5432 -e DB_USER=postgres -e DB_PASSWORD=postgres \
    -e AUTH_TYPE=scram-sha-256 -e POOL_MODE=transaction -e LISTEN_PORT=6432 -e MAX_CLIENT_CONN=1000 \
    -e DEFAULT_POOL_SIZE=5 -e MAX_PREPARED_STATEMENTS=200 "$(image 'edoburu/pgbouncer:[^@]+')"
  ready "$name-pgbouncer" pg_isready -h 127.0.0.1 -p 6432 -U postgres
  # Assigned first: a failure inside an echo's substitution would not fail this function.
  local postgres pgbouncer valkey services
  postgres=$(port "$name-postgres" 5432)
  pgbouncer=$(port "$name-pgbouncer" 6432)
  valkey=$(port "$name-valkey" 6379)
  services=$({ image '[^@]+'; cat "$root/tools/test-services.sh"; } | sha256sum | cut -d' ' -f1)
  echo "export TADOKU_LOCAL_TEST_SERVICES=$services"
  echo "export TADOKU_TEST_POSTGRES_URL='postgres://postgres:postgres@127.0.0.1:$postgres/postgres?sslmode=disable'"
  echo "export TADOKU_TEST_PGBOUNCER_URL='postgres://postgres:postgres@127.0.0.1:$pgbouncer/postgres?sslmode=disable'"
  echo "export TADOKU_TEST_VALKEY_URL='redis://127.0.0.1:$valkey'"
}

case ${1:-} in
  up) up ;;
  down) down ;;
  -h | --help) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p}' "$0" ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
