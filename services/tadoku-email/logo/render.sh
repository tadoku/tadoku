#!/usr/bin/env bash
# Renders the email header logo: paper-ui's wordmark.svg on a white tile, at 2x. Dark-mode clients invert the email's colours
# but not its images, so the tile is in the image: on the white card it is invisible, on a dark one it keeps the mark
# readable. Writes the PNG to Webv3's public/email/, which https://tadoku.app/email/logo.png serves. Run from anywhere:
# services/tadoku-email/logo/render.sh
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

TOOLS="$(mktemp -d)"
trap 'rm -rf "$TOOLS"' EXIT
curl -fsSL -o "$TOOLS/$ASSET" "https://github.com/linebender/resvg/releases/download/v$VERSION/$ASSET"
if command -v sha256sum >/dev/null; then sum="$(sha256sum "$TOOLS/$ASSET")"; else sum="$(shasum -a 256 "$TOOLS/$ASSET")"; fi
[[ ${sum%% *} == "$SHA256" ]] || { echo "$ASSET does not match its pinned SHA-256" >&2; exit 1; }
case "$ASSET" in
  *.zip) unzip -q "$TOOLS/$ASSET" -d "$TOOLS" ;;
  *) tar -xzf "$TOOLS/$ASSET" -C "$TOOLS" ;;
esac

# 1x: the wordmark, 190 wide, on a 202x46 tile, the size sent emails give the image. The tile's padding (left 4, right 8)
# plus the wordmark's own inset leaves about 8px of white on every side.
OUT="$TOOLS/logo.png"
"$TOOLS/resvg" --resources-dir "$BRAND" --width 404 --height 92 - "$OUT" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 202 46">
  <rect width="202" height="46" fill="#ffffff"/>
  <image xlink:href="wordmark.svg" x="4" y="1.8" width="190" height="42.4"/>
</svg>
SVG

mkdir -p "$ROOT/frontend/apps/webv3/public/email"
install -m 644 "$OUT" "$ROOT/frontend/apps/webv3/public/email/logo.png"
