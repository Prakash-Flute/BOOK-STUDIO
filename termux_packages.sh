#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
pkg update
pkg install nodejs-lts ffmpeg
printf '\nInstalled Node.js and FFmpeg. Run: bash start.sh\n'
