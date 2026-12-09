#!/usr/bin/env bash
# Lints .github/workflows with pinned actionlint and shellcheck releases, so CI and tools/check report the same
# findings. Its configuration is .github/actionlint.yaml. Usage: tools/ci/actionlint.sh [actionlint arguments]
set -euo pipefail

ACTIONLINT_VERSION=1.7.12
SHELLCHECK_VERSION=0.12.0
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64 | Linux-amd64)
    actionlint_platform=linux_amd64 shellcheck_platform=linux.x86_64
    actionlint_sha256=8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
    shellcheck_sha256=11b3672390576d2dc9d7172d52d51a90f917100b07e0f840a1a96bcc6bc9294e
    ;;
  Linux-aarch64 | Linux-arm64)
    actionlint_platform=linux_arm64 shellcheck_platform=linux.aarch64
    actionlint_sha256=325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6
    shellcheck_sha256=67c620344c90f87fe229844d537bc45499c9e6bb93efeb136d0ccf05b6f51aed
    ;;
  Darwin-x86_64)
    actionlint_platform=darwin_amd64 shellcheck_platform=darwin.x86_64
    actionlint_sha256=5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644
    shellcheck_sha256=5d7d970bb3b1f4bbc085bb832931732628969873df9e13678cd0204ab540fc65
    ;;
  Darwin-arm64)
    actionlint_platform=darwin_arm64 shellcheck_platform=darwin.aarch64
    actionlint_sha256=aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f
    shellcheck_sha256=c014f7e5f766d68c9ce6f2cd322f8c2b7e531dc7ad7f008b30ec76b6d606a307
    ;;
  *) echo "unsupported platform for actionlint: $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac
sha256_check=(sha256sum -c)
command -v sha256sum >/dev/null || sha256_check=(shasum -a 256 -c)

cache_dir="${TADOKU_CI_TOOLS_CACHE:-}"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
# fetch <dest> <url> <sha256> <archive member>: downloads and verifies a binary into dest unless already present.
fetch() {
  local dest=$1 url=$2 sha=$3 member=$4
  [[ -x $dest ]] && return 0
  mkdir -p "$(dirname "$dest")"
  curl --fail --silent --show-error --location --retry 3 --output "$tmp/archive.tar.gz" "$url"
  echo "$sha  $tmp/archive.tar.gz" | "${sha256_check[@]}" >/dev/null
  tar -xzf "$tmp/archive.tar.gz" -C "$tmp" "$member"
  mv "$tmp/$member" "$dest"
  chmod +x "$dest"
}
bin_root="${cache_dir:-$tmp}"
actionlint_bin="$bin_root/actionlint-$ACTIONLINT_VERSION-$actionlint_platform"
shellcheck_bin="$bin_root/shellcheck-$SHELLCHECK_VERSION-$shellcheck_platform"
fetch "$actionlint_bin" \
  "https://github.com/rhysd/actionlint/releases/download/v$ACTIONLINT_VERSION/actionlint_${ACTIONLINT_VERSION}_$actionlint_platform.tar.gz" \
  "$actionlint_sha256" actionlint
fetch "$shellcheck_bin" \
  "https://github.com/koalaman/shellcheck/releases/download/v$SHELLCHECK_VERSION/shellcheck-v$SHELLCHECK_VERSION.$shellcheck_platform.tar.gz" \
  "$shellcheck_sha256" "shellcheck-v$SHELLCHECK_VERSION/shellcheck"

cd "$(git rev-parse --show-toplevel)"
# -pyflakes= keeps the result independent of whatever pyflakes is installed.
"$actionlint_bin" -shellcheck="$shellcheck_bin" -pyflakes= "$@"
