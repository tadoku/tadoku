#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SQLC_VERSION="1.31.1"

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "missing required command: $1" >&2
    exit 1
  fi
}

require_cmd curl
require_cmd git
require_cmd tar

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64 | Linux-amd64)
    SQLC_PLATFORM="linux_amd64"
    SQLC_SHA256="497ae4fcdfa64c5b0c311ffe4c2bd991e43991e82e5367792ed78bc2dca27354"
    ;;
  Linux-aarch64 | Linux-arm64)
    SQLC_PLATFORM="linux_arm64"
    SQLC_SHA256="b7cae247740d0c51a1e657479e5b2d21e6fef428f596682a01bc55bf4ab8a23d"
    ;;
  Darwin-x86_64)
    SQLC_PLATFORM="darwin_amd64"
    SQLC_SHA256="c5af76772e3785d21663a62697056b383f07629979b1bd25b93872e73dbd519b"
    ;;
  Darwin-arm64)
    SQLC_PLATFORM="darwin_arm64"
    SQLC_SHA256="21602158c99eb1f2bae197a66abfb1941d1e9e50b23125bb193349c6b1acc71e"
    ;;
  *)
    echo "unsupported platform for sqlc code generation: $(uname -s) $(uname -m)" >&2
    exit 1
    ;;
esac

if command -v sha256sum >/dev/null 2>&1; then
  sha256_check=(sha256sum -c)
else
  sha256_check=(shasum -a 256 -c)
fi

tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT

cache_dir="${TADOKU_CI_TOOLS_CACHE:-}"
sqlc_bin="$tmp/sqlc"
if [[ -n $cache_dir ]]; then
  mkdir -p "$cache_dir"
  sqlc_bin="$cache_dir/sqlc-${SQLC_VERSION}-${SQLC_PLATFORM}"
fi
if [[ ! -x $sqlc_bin ]]; then
  archive="$tmp/sqlc.tar.gz"
  curl --fail --silent --show-error --location \
    "https://github.com/sqlc-dev/sqlc/releases/download/v${SQLC_VERSION}/sqlc_${SQLC_VERSION}_${SQLC_PLATFORM}.tar.gz" \
    --output "$archive"
  echo "${SQLC_SHA256}  ${archive}" | "${sha256_check[@]}" >/dev/null
  tar -xzf "$archive" -C "$tmp" sqlc
  if [[ $sqlc_bin != "$tmp/sqlc" ]]; then
    mv "$tmp/sqlc" "$sqlc_bin"
  fi
  chmod +x "$sqlc_bin"
fi

git -C "$ROOT" ls-files -z '*/sqlc.yaml' | while IFS= read -r -d '' config; do
  package_dir="$(dirname "$config")"
  echo "generating ${package_dir} with sqlc v${SQLC_VERSION}"
  (cd "$ROOT/${package_dir}" && "$sqlc_bin" generate)
done
