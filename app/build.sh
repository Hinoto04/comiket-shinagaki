#!/bin/sh
# Collects the phone app for publishing: app/build.sh <output folder> <version>
set -e
out=$1
version=$2
cd "$(dirname "$0")/.."
mkdir -p "$out"
cp -r app lib ui "$out/"
rm "$out/app/build.sh"
sed -i "s/const VERSION = 'dev'/const VERSION = '$version'/" "$out/app/sw.js"
grep -q "const VERSION = '$version'" "$out/app/sw.js"
printf '<!DOCTYPE html><meta charset="utf-8"><title>코미케 시나가키</title><meta http-equiv="refresh" content="0; url=app/"><a href="app/">코미케 시나가키 앱 열기</a>\n' > "$out/index.html"
# One missing file would stop the app from being stored on the phone at all
sed -n "/^const FILES/,/^\];/s/^  '\(.*\)',\{0,1\}$/\1/p" "$out/app/sw.js" | while read -r f; do
  [ -e "$out/app/$f" ] || { echo "missing: $f" >&2; exit 1; }
done
