#!/usr/bin/env bash
# One-shot setup: Jellyfin server, admin account, libraries, and the credentials
# the web app signs in with. Safe to re-run; it skips what already exists.
set -euo pipefail

cd "$(dirname "$0")/.."

JELLYFIN_URL="${JELLYFIN_URL:-http://localhost:8096}"
ADMIN_USER="${REELBASE_USER:-reelbase}"
ADMIN_PASS="${REELBASE_PASS:-reelbase}"
# Address the player opens in. Reachable from another machine than this one.
PUBLIC_URL="${REELBASE_PUBLIC_URL:-}"
if [ -z "$PUBLIC_URL" ]; then
  TS_IP=$(tailscale ip -4 2>/dev/null | head -1 || true)
  PUBLIC_URL="http://${TS_IP:-localhost}:8096"
fi
MOUNTED_MEDIA=$(docker inspect jellyfin --format '{{range .Mounts}}{{if eq .Destination "/media"}}{{.Source}}{{end}}{{end}}' 2>/dev/null || true)
MEDIA_DIR="${REELBASE_MEDIA:-${MOUNTED_MEDIA:-./media}}"
CONFIG_FILE="public/reelbase.config.json"
CLIENT='MediaBrowser Client="Reelbase Installer", Device="Script", DeviceId="reelbase-installer", Version="0.1.0"'

say() { printf '\n[reelbase] %s\n' "$1"; }
die() { printf '\n[reelbase] gagal: %s\n' "$1" >&2; exit 1; }

command -v docker >/dev/null || die "docker tidak ada di PATH"
command -v curl >/dev/null || die "curl tidak ada di PATH"
command -v python3 >/dev/null || die "python3 tidak ada di PATH"

# Tolerant reader: a failed request answers with plain text, and that is not an error here.
json() {
  python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(0)
print($1)"
}

if docker inspect jellyfin >/dev/null 2>&1; then
  say "memakai container jellyfin yang sudah ada"
  docker start jellyfin >/dev/null 2>&1 || true
else
  say "menyalakan Jellyfin"
  docker compose up -d
fi

say "menunggu Jellyfin siap di $JELLYFIN_URL"
for i in $(seq 1 90); do
  if curl -fsS -m 3 "$JELLYFIN_URL/System/Info/Public" >/dev/null 2>&1; then break; fi
  [ "$i" = 90 ] && die "Jellyfin tidak menjawab setelah 3 menit. Cek 'docker compose logs jellyfin'."
  sleep 2
done

WIZARD=$(curl -fsS "$JELLYFIN_URL/System/Info/Public" | json "str(d.get('StartupWizardCompleted')).lower()")
FIRST_USER=""

if [ "$WIZARD" != "true" ]; then
  say "menyelesaikan wizard awal Jellyfin"
  # Metadata in English: TMDb and AniDB return far more complete English text than
  # Indonesian, and the app's ID switch only translates its own chrome, not the server's
  # titles. A library that inherits this setting follows it on every later scan.
  curl -fsS -X POST "$JELLYFIN_URL/Startup/Configuration" \
    -H 'Content-Type: application/json' \
    -d '{"UICulture":"en-US","MetadataCountryCode":"US","PreferredMetadataLanguage":"en"}' >/dev/null

  # This build creates the first account on this GET, passwordless. Ask for it before
  # finishing the wizard: afterwards the endpoint needs auth and returns 401.
  FIRST_USER=$(curl -sS "$JELLYFIN_URL/Startup/User" | json "d.get('Name','')")

  curl -fsS -X POST "$JELLYFIN_URL/Startup/RemoteAccess" \
    -H 'Content-Type: application/json' \
    -d '{"EnableRemoteAccess":false,"EnableAutomaticPortMapping":false}' >/dev/null

  curl -fsS -X POST "$JELLYFIN_URL/Startup/Complete" >/dev/null
else
  say "wizard sudah selesai, memakai akun yang ada"
fi

auth() {
  curl -sS -X POST "$JELLYFIN_URL/Users/AuthenticateByName" \
    -H "Authorization: $CLIENT" \
    -H 'Content-Type: application/json' \
    -d "{\"Username\":\"$1\",\"Pw\":\"$2\"}" 2>/dev/null || true
}

# Jellyfin creates the first account itself and leaves it passwordless, so sign in
# as that one to get admin rights, then create the account the app uses.
say "masuk sebagai $ADMIN_USER"
AUTH=$(auth "$ADMIN_USER" "$ADMIN_PASS")
TOKEN=$(printf '%s' "$AUTH" | json "d.get('AccessToken','')")

if [ -z "$TOKEN" ]; then
  FIRST_USER="${FIRST_USER:-$(curl -sS "$JELLYFIN_URL/Startup/User" | json "d.get('Name','')")}"
  if [ -n "$FIRST_USER" ]; then
    say "akun '$ADMIN_USER' belum ada, masuk sebagai akun pertama '$FIRST_USER'"
    AUTH=$(auth "$FIRST_USER" "")
    TOKEN=$(printf '%s' "$AUTH" | json "d.get('AccessToken','')")
  fi
fi

if [ -z "$TOKEN" ]; then
  die "tidak bisa masuk ke Jellyfin. Server ini tampaknya sudah punya akun dengan sandi.
  Pilihan: set REELBASE_USER / REELBASE_PASS ke akun admin yang sudah ada, atau mulai
  dari nol: docker compose down && sudo rm -rf data/jellyfin/config && ./scripts/install.sh"
fi
USER_ID=$(printf '%s' "$AUTH" | json "d['User']['Id']")
AUTH_HEADER="Authorization: $CLIENT, Token=\"$TOKEN\""

# Signed in as the first account: make sure the account the app uses exists and can
# manage libraries, so the credentials written to the config file actually work.
SIGNED_IN=$(printf '%s' "$AUTH" | json "d['User']['Name']")
if [ "$SIGNED_IN" != "$ADMIN_USER" ]; then
  say "membuat akun aplikasi '$ADMIN_USER'"
  CREATED=$(curl -sS -X POST "$JELLYFIN_URL/Users/New" \
    -H "$AUTH_HEADER" -H 'Content-Type: application/json' \
    -d "{\"Name\":\"$ADMIN_USER\",\"Password\":\"$ADMIN_PASS\"}")
  APP_USER_ID=$(printf '%s' "$CREATED" | json "d.get('Id','')")

  if [ -n "$APP_USER_ID" ]; then
    curl -fsS -X POST "$JELLYFIN_URL/Users/$APP_USER_ID/Policy" \
      -H "$AUTH_HEADER" -H 'Content-Type: application/json' \
      -d '{"IsAdministrator":true,"IsHidden":false,"EnableAllFolders":true,"EnabledFolders":[],"AuthenticationProviderId":"Jellyfin.Server.Implementations.Users.DefaultAuthenticationProvider","PasswordResetProviderId":"Jellyfin.Server.Implementations.Users.DefaultPasswordResetProvider"}' >/dev/null
    APP_AUTH=$(auth "$ADMIN_USER" "$ADMIN_PASS")
    APP_TOKEN=$(printf '%s' "$APP_AUTH" | json "d.get('AccessToken','')")
    if [ -z "$APP_TOKEN" ]; then
      die "akun '$ADMIN_USER' dibuat tapi tidak bisa dipakai masuk. Cek log Jellyfin."
    fi
    AUTH="$APP_AUTH"
    TOKEN="$APP_TOKEN"
    USER_ID=$(printf '%s' "$AUTH" | json "d['User']['Id']")
    AUTH_HEADER="Authorization: $CLIENT, Token=\"$TOKEN\""
  else
    say "akun '$ADMIN_USER' sudah ada, memakai izin akun '$SIGNED_IN'"
    ADMIN_USER="$SIGNED_IN"
    ADMIN_PASS=""
  fi
fi

say "menyiapkan folder media di $MEDIA_DIR"
# Docker owns the mount, so let the container create the folders.
docker exec jellyfin sh -c 'mkdir -p /media/Movies /media/Shows /media/Anime' ||
  die "tidak bisa membuat folder media di dalam container"

create_library() {
  local name="$1" type="$2" path="$3"
  local existing
  existing=$(curl -fsS -H "$AUTH_HEADER" "$JELLYFIN_URL/Library/VirtualFolders" |
    json "'|'.join(f.get('Name','') + '=' + (f.get('Locations') or [''])[0] for f in d)")

  # Same folder already covered by any library: adding another would just scan it twice.
  if printf '%s' "$existing" | grep -qF "=$path|" || printf '%s' "$existing" | grep -qF "=$path"; then
    say "folder $path sudah masuk library"
    return
  fi

  curl -fsS -X POST "$JELLYFIN_URL/Library/VirtualFolders?name=$name&collectionType=$type&paths=$path&refreshLibrary=true" \
    -H "$AUTH_HEADER" >/dev/null
  say "library '$name' dibuat"
}

# Container melihat media lewat /media (lihat docker-compose.yml).
create_library "Film" movies /media/Movies
create_library "Serial" tvshows /media/Shows
create_library "Anime" tvshows /media/Anime

say "menulis $CONFIG_FILE"
mkdir -p "$(dirname "$CONFIG_FILE")"
cat > "$CONFIG_FILE" <<JSON
{
  "baseUrl": "/jellyfin",
  "publicUrl": "$PUBLIC_URL",
  "username": "$ADMIN_USER",
  "password": "$ADMIN_PASS"
}
JSON

say "selesai"
cat <<INFO

  Jellyfin   : $JELLYFIN_URL  (user: $ADMIN_USER, sandi: $ADMIN_PASS)
  Putar di   : $PUBLIC_URL  (harus bisa dibuka dari browser kamu)
  User id    : $USER_ID
  Media      : $MEDIA_DIR/{Movies,Shows,Anime}
  Web app    : npm install && npm run dev  ->  http://localhost:5199

  Taruh berkas film di $MEDIA_DIR/Movies, serial di Shows, dan anime di Anime.
  Ubah akun saat init dengan REELBASE_USER / REELBASE_PASS sebelum menjalankan script.
  Kalau browser ada di mesin lain, set REELBASE_PUBLIC_URL ke alamat Jellyfin yang bisa
  diakses dari sana (mis. http://100.x.x.x:8096) lalu jalankan ulang script ini.
INFO
