#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
PORT="${PORT:-8080}"
HOST="${HOST:-127.0.0.1}"
STORAGE="${BOOK_STUDIO_HOME:-/storage/emulated/0/BOOK_STUDIO}"

printf '\n  BOOK STUDIO — local writing server\n'
printf '  Checking runtime…\n'
if ! command -v node >/dev/null 2>&1; then
  printf '\nNode.js is required. Install it with:\n  pkg install nodejs-lts\n'
  exit 1
fi
if ! node --version >/dev/null 2>&1; then echo 'Node.js could not start.'; exit 1; fi
if ! mkdir -p "$STORAGE" 2>/dev/null; then
  echo "Cannot access $STORAGE. Run termux-setup-storage and grant permission."
  exit 1
fi
export PORT HOST BOOK_STUDIO_HOME="$STORAGE"
echo "  Node.js: $(node --version)"
if command -v ffmpeg >/dev/null 2>&1; then
  echo "  FFmpeg: $(ffmpeg -version 2>/dev/null | head -n 1)"
else
  echo '  FFmpeg: not installed (writing works; media trimming needs pkg install ffmpeg)'
fi
printf '  Storage: %s\n' "$STORAGE"
printf '  Address: http://%s:%s\n\n' "$HOST" "$PORT"
echo '  Keep Termux running while BOOK STUDIO is open.'
echo '  Press Ctrl+C to stop the server.'
echo
node server.js
