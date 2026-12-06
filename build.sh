#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist
rm -f dist/ym-fisher2.xpi
zip -qr dist/ym-fisher2.xpi manifest.json background.js content.js popup.html popup.js folder.html folder.js lib -x '*.DS_Store'
ls -l dist/ym-fisher2.xpi
