#!/usr/bin/env bash
# Fills the library with three real titles so the app has something to show:
# one film, one series with several episodes, one anime with several episodes.
# The video bytes are generated placeholders; every piece of metadata (poster,
# synopsis, cast, provider id) is fetched by Jellyfin from TMDb or AniDB.
set -euo pipefail

cd "$(dirname "$0")/.."

JELLYFIN_URL="${JELLYFIN_URL:-http://localhost:8096}"
ADMIN_USER="${REELBASE_USER:-reelbase}"
ADMIN_PASS="${REELBASE_PASS:-reelbase}"
CLIENT='MediaBrowser Client="Reelbase Seeder", Device="Script", DeviceId="reelbase-seed", Version="0.1.0"'
FFMPEG=/usr/lib/jellyfin-ffmpeg/ffmpeg

say() { printf '\n[seed] %s\n' "$1"; }
die() { printf '\n[seed] gagal: %s\n' "$1" >&2; exit 1; }

json() {
  python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(0)
print($1)"
}

docker inspect jellyfin >/dev/null 2>&1 || die "container jellyfin tidak ada. Jalankan ./scripts/install.sh dulu."

say "membersihkan berkas uji lama"
docker exec jellyfin sh -c '
  rm -rf "/media/Movies/Tanjung Berduri (2024)" \
         "/media/Movies/Test Film (2024)" \
         "/media/Shows/Dapur Malam (2023)" \
         "/media/Shows/Kota Tanpa Jendela (2024)" \
         "/media/Shows/Test Show (2023)" \
         "/media/Anime/Peta Jalur Malam (2024)" \
         "/media/Anime/Test Anime (2022)"
' 2>/dev/null || true

say "membuat berkas video placeholder"
docker exec jellyfin sh -c "
set -e
FF=$FFMPEG
rm -f '/media/Shows/The Mentalist (2008)/Season 01/'*.mp4 \
      '/media/Shows/The Mentalist (2008)/Season 02/'*.mp4 \
      '/media/Anime/Guilty Crown (2011)/Season 01/'*.mp4
mkdir -p '/media/Movies/Jack Reacher (2012)' \
         '/media/Shows/The Mentalist (2008)/Season 01' \
         '/media/Shows/The Mentalist (2008)/Season 02' \
         '/media/Anime/Guilty Crown (2011)/Season 01'

clip() {
  [ -f \"\$1\" ] && return 0
  \$FF -hide_banner -loglevel error -f lavfi -i 'testsrc=size=640x360:rate=15' -t 10 \
    -c:v libx264 -preset ultrafast -pix_fmt yuv420p \"\$1\"
}

clip '/media/Movies/Jack Reacher (2012)/Jack Reacher (2012).mp4'

# Full seasons, not samples. The Mentalist runs 23 episodes per season and
# Guilty Crown is a single 22-episode run, so a half-filled season would read as
# a broken library instead of a seeded one.
for e in \$(seq -w 1 23); do
  clip \"/media/Shows/The Mentalist (2008)/Season 01/The Mentalist (2008) - S01E\$e.mp4\"
  clip \"/media/Shows/The Mentalist (2008)/Season 02/The Mentalist (2008) - S02E\$e.mp4\"
done
for e in \$(seq -w 1 22); do
  clip \"/media/Anime/Guilty Crown (2011)/Season 01/Guilty Crown (2011) - S01E\$e.mp4\"
done
"

say "masuk ke Jellyfin"
AUTH=$(curl -sS -X POST "$JELLYFIN_URL/Users/AuthenticateByName" \
  -H "Authorization: $CLIENT" -H 'Content-Type: application/json' \
  -d "{\"Username\":\"$ADMIN_USER\",\"Pw\":\"$ADMIN_PASS\"}") || true
TOKEN=$(printf '%s' "$AUTH" | json "d.get('AccessToken','')")
[ -n "$TOKEN" ] || die "tidak bisa masuk sebagai '$ADMIN_USER'. Cek REELBASE_USER / REELBASE_PASS."
USER_ID=$(printf '%s' "$AUTH" | json "d['User']['Id']")
AUTH_HEADER="Authorization: $CLIENT, Token=\"$TOKEN\""

say "memindai library"
curl -s -o /dev/null -X POST -H "$AUTH_HEADER" "$JELLYFIN_URL/Library/Refresh"

QUERY='Recursive=true&IncludeItemTypes=Movie,Series&Fields=ProviderIds,Path,ProductionYear,Overview,ImageTags,RecursiveItemCount&Limit=50'
for i in $(seq 1 40); do
  sleep 3
  BODY=$(curl -s -H "$AUTH_HEADER" "$JELLYFIN_URL/Users/$USER_ID/Items?$QUERY")
  TOTAL=$(printf '%s' "$BODY" | json "d.get('TotalRecordCount',0)")
  [ "${TOTAL:-0}" -ge 3 ] && break
  [ "$i" = 40 ] && die "library tidak terisi setelah 2 menit. Cek 'docker logs jellyfin'."
done

# Metadata arrives a little after the item itself, so wait for a poster before reporting.
say "menunggu metadata dari TMDb / AniDB"
for i in $(seq 1 20); do
  BODY=$(curl -s -H "$AUTH_HEADER" "$JELLYFIN_URL/Users/$USER_ID/Items?$QUERY")
  READY=$(printf '%s' "$BODY" | json "sum(1 for i in d.get('Items',[]) if i.get('ImageTags'))")
  [ "${READY:-0}" -ge 3 ] && break
  sleep 3
done

printf '\n%-8s %-24s %-6s %-30s %-8s %s\n' JENIS JUDUL TAHUN PROVIDER POSTER EPISODE
printf '%s' "$BODY" | python3 -c "
import sys, json
d = json.load(sys.stdin)
for i in sorted(d.get('Items', []), key=lambda x: x['Type']):
    ids = ','.join(f'{k}:{v}' for k, v in (i.get('ProviderIds') or {}).items())
    poster = 'ya' if i.get('ImageTags') else 'tidak'
    eps = i.get('RecursiveItemCount') or '-'
    print(f\"{i['Type']:<8} {i['Name'][:24]:<24} {str(i.get('ProductionYear','')):<6} {ids[:30]:<30} {poster:<8} {eps}\")
"

printf '\nSelesai. Buka app, judul di atas muncul sebagai tersedia.\n'
printf 'Judul lain di luar tiga ini otomatis tampil sebagai belum tersedia di halaman Jelajah.\n'
