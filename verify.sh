#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
node --check server.js
node --check drive.js
node --check public/app.js
printf 'Syntax checks passed.\n'
