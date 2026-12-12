#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail

REPO='BOOK-STUDIO'
SOURCE_ROOT="$(cd "$(dirname "$0")" && pwd)"
CONFIG_DIR="$HOME/.config/book-studio"
TOKEN_FILE="$CONFIG_DIR/github_token"
ASKPASS_FILE="$CONFIG_DIR/git-askpass.sh"
OWNER_FILE="$CONFIG_DIR/github_owner"
PREFIX_BIN="${PREFIX:-/data/data/com.termux/files/usr}/bin"
APP_HOME="$HOME/BOOK-STUDIO"
API='https://api.github.com'

fail() { printf '\n[ERROR] %s\n' "$*" >&2; exit 1; }

if [[ -z "${PREFIX:-}" || ! -d "${PREFIX:-/data/data/com.termux/files/usr}" ]]; then
  printf '[WARN] PREFIX was not detected; assuming a standard Termux installation.\n'
fi

for cmd in curl git; do
  command -v "$cmd" >/dev/null 2>&1 || fail "$cmd is required. Run: pkg install $cmd"
done

mkdir -p "$CONFIG_DIR"
chmod 700 "$CONFIG_DIR"

# Reuse the existing YTDT token when present; otherwise ask once and store it privately.
if [[ ! -s "$TOKEN_FILE" && -s "$HOME/.config/ytdt/github_token" ]]; then
  install -m 600 "$HOME/.config/ytdt/github_token" "$TOKEN_FILE"
  printf '[+] Reusing the existing YTDT GitHub token (copied to BOOK STUDIO private config).\n'
fi

if [[ ! -s "$TOKEN_FILE" ]]; then
  printf 'GitHub Personal Access Token (input hidden): '
  IFS= read -r -s TOKEN
  printf '\n'
  [[ -n "$TOKEN" ]] || fail 'No GitHub token supplied.'
  umask 077
  printf '%s' "$TOKEN" > "$TOKEN_FILE"
  unset TOKEN
  chmod 600 "$TOKEN_FILE"
fi

TOKEN="$(<"$TOKEN_FILE")"
[[ -n "$TOKEN" ]] || fail 'GitHub token file is empty.'

API_HEADERS=(
  -H "Authorization: Bearer $TOKEN"
  -H 'Accept: application/vnd.github+json'
  -H 'X-GitHub-Api-Version: 2022-11-28'
)

USER_JSON="$(curl -fsS "${API_HEADERS[@]}" "$API/user")" || fail 'GitHub token could not authenticate. Check the token and its repository permissions.'
OWNER="$(printf '%s' "$USER_JSON" | sed -n 's/.*"login"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
[[ -n "$OWNER" ]] || fail 'Could not read the authenticated GitHub username.'
printf '%s\n' "$OWNER" > "$OWNER_FILE"
chmod 600 "$OWNER_FILE"
printf '\n[+] Authenticated GitHub account: %s\n' "$OWNER"
printf '[+] Target repository: %s/%s\n' "$OWNER" "$REPO"

printf '\nRepository visibility:\n  1) Public\n  2) Private (default)\nChoose [1/2]: '
read -r VISIBILITY_CHOICE
case "$VISIBILITY_CHOICE" in
  1) PRIVATE=false ;;
  ''|2) PRIVATE=true ;;
  *) fail 'Choose 1 for Public or 2 for Private.' ;;
esac

REPO_URL="https://github.com/${OWNER}/${REPO}.git"
REPO_API="$API/repos/$OWNER/$REPO"
STATUS="$(curl -sS -o "$CONFIG_DIR/repository-check.json" -w '%{http_code}' "${API_HEADERS[@]}" "$REPO_API")"
if [[ "$STATUS" == '404' ]]; then
  CREATE_BODY="$(printf '{"name":"%s","description":"Local-first book writing and publishing studio for Android Termux","private":%s,"auto_init":false}' "$REPO" "$PRIVATE")"
  CREATE_STATUS="$(curl -sS -o "$CONFIG_DIR/repository-create.json" -w '%{http_code}' -X POST "${API_HEADERS[@]}" -H 'Content-Type: application/json' -d "$CREATE_BODY" "$API/user/repos")"
  case "$CREATE_STATUS" in
    201) printf '[+] Created GitHub repository (%s).\n' "$( [[ "$PRIVATE" == true ]] && printf 'private' || printf 'public' )" ;;
    422) printf '[INFO] Repository already exists or the name is unavailable; trying to use it.\n' ;;
    *) cat "$CONFIG_DIR/repository-create.json" >&2; fail "GitHub repository creation failed (HTTP $CREATE_STATUS). The token needs permission to create repositories." ;;
  esac
elif [[ "$STATUS" == '200' ]]; then
  printf '[INFO] Repository already exists. Existing commits will be preserved; the current app files will be committed as an update.\n'
else
  cat "$CONFIG_DIR/repository-check.json" >&2
  fail "Could not inspect the target repository (HTTP $STATUS)."
fi

# Create an askpass helper without putting the PAT into the remote URL or Git config.
cat > "$ASKPASS_FILE" <<'ASKPASS'
#!/data/data/com.termux/files/usr/bin/bash
case "${1:-}" in
  *Username*) printf '%s\n' 'x-access-token' ;;
  *Password*) cat "${BOOK_STUDIO_GITHUB_TOKEN_FILE:?}" ;;
  *) printf '\n' ;;
esac
ASKPASS
chmod 700 "$ASKPASS_FILE"
export BOOK_STUDIO_GITHUB_TOKEN_FILE="$TOKEN_FILE"
export GIT_ASKPASS="$ASKPASS_FILE"
export GIT_TERMINAL_PROMPT=0

if [[ -d "$APP_HOME/.git" ]]; then
  git -C "$APP_HOME" remote set-url origin "$REPO_URL"
  git -C "$APP_HOME" -c credential.helper= pull --ff-only origin main || true
else
  if [[ -e "$APP_HOME" ]]; then
    BACKUP="$HOME/BOOK-STUDIO-code-backup-$(date +%Y%m%d-%H%M%S)"
    mv "$APP_HOME" "$BACKUP"
    printf '[+] Existing code folder backed up to %s\n' "$BACKUP"
  fi
  mkdir -p "$(dirname "$APP_HOME")"
  git -c credential.helper= clone "$REPO_URL" "$APP_HOME" || {
    mkdir -p "$APP_HOME"
    git -C "$APP_HOME" init -b main
    git -C "$APP_HOME" remote add origin "$REPO_URL"
  }
fi

# Copy source files into the clone while preserving .git and excluding local data/secrets.
tar -C "$SOURCE_ROOT" \
  --exclude='./.git' \
  --exclude='./node_modules' \
  --exclude='./.env' \
  --exclude='./.env.*' \
  --exclude='./.config' \
  --exclude='./BOOK_STUDIO' \
  --exclude='./BOOK-STUDIO' \
  -cf - . | tar -C "$APP_HOME" -xf -

cd "$APP_HOME"
# Publish from main consistently, while retaining any existing main history.
if git show-ref --verify --quiet refs/remotes/origin/main; then
  git checkout -B main origin/main
else
  git checkout -B main
fi
git config user.name "$OWNER"
git config user.email "$OWNER@users.noreply.github.com"
git add -A
if ! git diff --cached --quiet; then
  git commit -m 'Publish BOOK STUDIO Termux application'
fi

# If a just-created/empty repo has no branch yet, make the first main branch push.
if ! git rev-parse --verify HEAD >/dev/null 2>&1; then
  fail 'The local Git repository has no commit; cannot publish.'
fi
if ! git -c credential.helper= push -u origin main; then
  fail 'Git push failed. Check that the PAT has Contents: Read and write access (and repository creation permission if creating a new repo). No existing remote commits were force-overwritten.'
fi

# Install global Termux commands.
mkdir -p "$PREFIX_BIN"
install -m 755 "$SOURCE_ROOT/termux/book" "$PREFIX_BIN/book"
ln -sf "$PREFIX_BIN/book" "$PREFIX_BIN/bookstudio"

# Ensure dependencies are available; do not touch the book-data directory.
if command -v pkg >/dev/null 2>&1; then
  pkg install -y git curl nodejs-lts ffmpeg
fi

if command -v termux-setup-storage >/dev/null 2>&1; then
  printf '\n[+] Requesting Android shared-storage access (grant the Android prompt).\n'
  termux-setup-storage || true
fi

# Syntax verification before launching.
cd "$APP_HOME"
npm run check
bash verify.sh

printf '\n============================================================\n'
printf ' BOOK STUDIO IS INSTALLED\n'
printf ' GitHub: %s\n' "$REPO_URL"
printf ' Code:   %s\n' "$APP_HOME"
printf ' Books:  /storage/emulated/0/BOOK_STUDIO\n'
printf ' Global: book  (also: bookstudio)\n'
printf '============================================================\n'
printf '\nStart BOOK STUDIO now with:\n\n  book\n\n'
