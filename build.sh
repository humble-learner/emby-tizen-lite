#!/bin/sh
set -eu
cd "$(dirname "$0")"
VERSION=$(grep '<widget' config.xml | sed -n 's/.* version="\([0-9.]*\)".*/\1/p')
mkdir -p dist
# icon.png is stored as base64 in git so the repo stays text-only.
if [ ! -f icon.png ] && [ -f icon.png.b64 ]; then
  base64 -d icon.png.b64 > icon.png
fi
OUT="dist/EmbyTizenLite-${VERSION}.wgt"
rm -f "$OUT"
zip -r "$OUT" config.xml index.html icon.png css js >/dev/null
echo "$OUT"
unzip -l "$OUT"
