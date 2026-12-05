#!/usr/bin/env bash
# Renders the email header logo: Webv3's header lockup (paper-ui's cut-meter.svg and wordmark-accent.svg, sized and
# spaced as HeaderBrand at its base breakpoint) on a white tile, at 2x. Dark-mode clients invert the email's colours
# but not its images, so the tile is in the image: on the white card it is invisible, on a dark one it keeps the mark
# readable. Writes the same PNG to Webv2's and Webv3's public/email/, so https://tadoku.app/email/logo.png serves it
# before and after Webv3 replaces Webv2. Run from anywhere: services/tadoku-email/logo/render.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BRAND="$ROOT/frontend/packages/paper-ui/src/assets/brand"
VERSION=0.49.0

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) ASSET=resvg-linux-x86_64.tar.gz SHA256=216637e75e909e53e3098b0875cd5f7da2fdc8b4359771b4a29b539afff9d3f5 ;;
  Linux-aarch64) ASSET=resvg-linux-aarch64.tar.gz SHA256=00356cb6984836d7638fe10597a01ec4776b0c356e164538f165eca067f0d982 ;;
  Darwin-arm64) ASSET=resvg-macos-aarch64.zip SHA256=847acb5210c7c6244b5e8f07dd62fa1ce596108cce8193628ebfd5750504b259 ;;
  Darwin-x86_64) ASSET=resvg-macos-x86_64.zip SHA256=7c92cba55348f0254707c8d2c61e71651296981f8ccfadf8477782e91db5e171 ;;
  *) echo "no pinned resvg build for $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac

TOOLS="${XDG_CACHE_HOME:-$HOME/.cache}/tadoku/resvg-$VERSION"
RESVG="$TOOLS/resvg"
if [[ ! -x $RESVG ]]; then
  mkdir -p "$TOOLS"
  curl -fsSL -o "$TOOLS/$ASSET" "https://github.com/linebender/resvg/releases/download/v$VERSION/$ASSET"
  if command -v sha256sum >/dev/null; then sum="$(sha256sum "$TOOLS/$ASSET")"; else sum="$(shasum -a 256 "$TOOLS/$ASSET")"; fi
  [[ ${sum%% *} == "$SHA256" ]] || { echo "$ASSET does not match its pinned SHA-256" >&2; rm -f "$TOOLS/$ASSET"; exit 1; }
  case "$ASSET" in
    *.zip) unzip -oq "$TOOLS/$ASSET" -d "$TOOLS" ;;
    *) tar -xzf "$TOOLS/$ASSET" -C "$TOOLS" ;;
  esac
fi

# 1x: a 40px mark, an 8px gap and the 142x26 wordmark, centred on a 202x46 tile. The tile's padding (left 4, right 8,
# top and bottom 3) plus the mark's own inset leaves about 8px of white on every side.
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT
"$RESVG" --resources-dir "$BRAND" --width 404 --height 92 - "$OUT" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="-4 -3 202 46">
  <rect x="-4" y="-3" width="202" height="46" fill="#ffffff"/>
  <image xlink:href="cut-meter.svg" width="40" height="40"/>
  <image xlink:href="wordmark-accent.svg" x="48" y="7" width="142" height="26"/>
</svg>
SVG

for app in webv2 webv3; do
  mkdir -p "$ROOT/frontend/apps/$app/public/email"
  install -m 644 "$OUT" "$ROOT/frontend/apps/$app/public/email/logo.png"
done
