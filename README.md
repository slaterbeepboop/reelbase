# Reelbase

Pelacak tontonan di atas Jellyfin: katalog film, serial, dan anime yang kamu tandai sendiri, dengan centang per judul dan per episode. Reelbase tidak memutar apa pun sendiri. Tombol putar membuka Jellyfin, jadi transcoding, subtitle, dan progres tetap diurus server.

## Katalog dan ketersediaan

Dua hal yang terpisah:

- **Katalog** hidup di SQLite di mesin ini (`~/.local/share/reelbase/reelbase.db`, atau `REELBASE_DATA`). Semua judul yang ada di pustaka Jellyfin disalin masuk saat pustaka dimuat, dan judul yang kamu tandai dari pencarian masuk tanpa menunggu berkas.
- **Ketersediaan** dibaca dari pustaka setiap kali halaman dibuka, tidak pernah disimpan.

Satu asumsi yang menopang keduanya: semua yang ada di Jellyfin sudah dilacak di Reelbase, sedangkan yang dilacak belum tentu ada di Jellyfin. Judul di Jellyfin yang tidak ada di katalog tidak pernah muncul di halaman mana pun.

Kartu yang berkasnya tidak ada membawa ikon cloud coret dan tidak punya tombol putar. Centangnya tetap bekerja, disimpan di katalog. Halaman Film, TV, dan Anime membaca katalog, bukan pustaka.

## Yang disimpan di SQLite

Semua state aplikasi, bukan di peramban:

| Tabel | Isi |
| --- | --- |
| `titles` | satu baris per judul: nama, jenis, tahun, poster, genre, id provider, sinopsis, `watched` |
| `episode_ticks` | centang per episode, kunci `(title_key, season, episode)` |
| `app_state` | satu baris: sesi Jellyfin, bahasa, penanda luring, device id |

Berkasnya di `~/.local/share/reelbase/reelbase.db` (ikut `XDG_DATA_HOME`), bisa dipindah dengan `REELBASE_DATA` atau `REELBASE_DB`. Hapus berkas itu untuk memulai dari nol; pustaka Jellyfin akan mengisi ulang katalog saat halaman dibuka.

Peramban tidak menyimpan apa pun. Hanya ada satu kunci `reelbase.track` yang dibaca sekali kalau katalog server masih kosong, untuk memindahkan katalog versi lama, lalu dihapus.

Centang judul yang berkasnya ada ditulis ke dua tempat: tabel `titles` dan `PlayedItems` Jellyfin. Yang tanpa berkas hanya ada di tabel.

## Menjalankan

```bash
./scripts/install.sh          # sekali jalan: Jellyfin, akun, library, kredensial app
npm install
npm start                     # build lalu sajikan di http://127.0.0.1:5200
```

`npm start` menjalankan satu proses Node (`scripts/serve.mjs`): menyajikan `dist/`, meneruskan `/jellyfin` dan `/tmdb`, dan menyimpan seluruh state di SQLite. `npm run dev` tetap ada untuk mengembangkan UI, tapi panah `/api` diarahkan ke server di port 5200.

`install.sh` menyalakan Jellyfin lewat Docker, menyelesaikan wizard, membuat akun aplikasi, menyiapkan library `Film`, `Serial`, dan `Anime`, lalu menulis `public/reelbase.config.json`. Script ini aman dijalankan berulang: yang sudah ada dilewati.

Akun dan alamat bisa diganti sebelum install:

```bash
REELBASE_USER=keluarga REELBASE_PASS=sandi-panjang ./scripts/install.sh
```

| Variabel | Default | Arti |
| --- | --- | --- |
| `REELBASE_USER` | `reelbase` | Akun Jellyfin yang dipakai app |
| `REELBASE_PASS` | `reelbase` | Sandi akun itu |
| `REELBASE_MEDIA` | mount `/media` container | Folder media di host |
| `REELBASE_PUBLIC_URL` | `http://<ip-tailscale>:8096` | Alamat Jellyfin yang dibuka browser saat memutar |
| `JELLYFIN_URL` | `http://localhost:8096` | Alamat API dari sisi mesin ini |

Berkas media ditaruh di `media/Movies`, `media/Shows`, dan `media/Anime`. Jellyfin memindainya sendiri; setelah itu tekan "Buka pengaturan library Jellyfin" di halaman kosong, atau jalankan `docker exec jellyfin curl` tidak perlu, cukup `Library/Refresh` dari dashboard.

## Kenapa ada proxy `/jellyfin`

Browser pengguna sering ada di mesin lain, jadi `localhost:8096` di sana bukan server ini. App memanggil API lewat `/jellyfin` pada origin yang sama, dan dev server meneruskannya ke `JELLYFIN_URL`. Tombol putar memakai `publicUrl` supaya tab Jellyfin yang terbuka tetap bisa diakses dari browser itu.

## Susunan

| Berkas | Isi |
| --- | --- |
| `src/App.tsx` | Rute hash, halaman Discovery, film/tv/anime, judul, tanpa-berkas, cari, hubungkan |
| `src/jellyfin.ts` | Panggilan API Jellyfin dan pembentukan URL gambar serta tautan putar |
| `src/components.tsx` | Kartu, grid, penanda, centang, status kosong, deteksi anime |
| `src/store.ts` | Klien state: katalog, sesi, bahasa, opt-out |
| `scripts/serve.mjs` | Satu-satunya server: statis, proxy, SQLite |
| `scripts/install.sh` | Setup sekali jalan |
| `docker-compose.yml` | Jellyfin beserta mount media |

## Anime

Jellyfin sendiri tidak punya konsep anime. Reelbase mengenali anime dari tiga tanda: genre `Anime`, genre `Animation` dengan negara produksi `Japan`, atau folder induk bernama `Anime` di path berkas. Kalau plugin Shokofin terpasang, genre dan metadata dari Shoko otomatis terpakai. Halaman judul anime menampilkan tab musim dan daftar episode berkode `M1·E03`, dengan centang sudah ditonton. Centang itu disimpan di katalog peramban, dan ditulis balik ke server kalau berkas episodenya ada.

## Catatan Jellyfin 12.4

`POST /Startup/User` menjawab 404 di build ini. Akun pertama dibuat Jellyfin sendiri saat `GET /Startup/User` dipanggil, tanpa sandi. `install.sh` memakai akun itu untuk masuk, lalu membuat akun aplikasi dengan sandi sendiri dan izin admin.
