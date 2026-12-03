# Reelbase

Pelacak tontonan di atas Jellyfin: katalog film, serial, dan anime yang kamu tandai sendiri, dengan centang per judul dan per episode. Reelbase tidak memutar apa pun sendiri. Tombol putar membuka Jellyfin, jadi transcoding, subtitle, dan progres tetap diurus server.

## Katalog dan ketersediaan

Dua hal yang terpisah:

- **Katalog** hidup di SQLite di mesin ini (`~/.local/share/reelbase/reelbase.db`, atau `REELBASE_DATA`). Semua judul yang ada di pustaka Jellyfin disalin masuk saat pustaka dimuat, dan judul yang kamu tandai dari pencarian masuk tanpa menunggu berkas.
- **Ketersediaan** dibaca dari pustaka setiap kali halaman dibuka, tidak pernah disimpan.

Satu asumsi yang menopang keduanya: semua yang ada di Jellyfin sudah dilacak di Reelbase, sedangkan yang dilacak belum tentu ada di Jellyfin. Judul di Jellyfin yang tidak ada di katalog tidak pernah muncul di halaman mana pun.

Kartu yang berkasnya tidak ada membawa ikon cloud coret dan tidak punya tombol putar. Centangnya tetap bekerja, disimpan di katalog. Halaman Film, TV, dan Anime membaca katalog, bukan pustaka.

## Cari dan penanda

Pencarian terkurung di halaman tempat ia dimulai. Dari Anime, `#/anime/cari?q=...` hanya mengembalikan anime dan nav tetap menyala di Anime. Dari Film dan TV sama. Dari Discovery, tanpa seksi, pencarian mencakup film dan serial sekaligus.

Penanda katalog (ikon bookmark) hanya menambah, dan hanya muncul di kartu hasil pencarian. Melepas judul dilakukan di halaman detailnya, satu arah di sana. Melepas judul yang berkasnya ada meninggalkan baris di `removed_titles`, jadi pemuatan pustaka berikutnya tidak memasangnya kembali. Memasangnya lagi menghapus baris itu.

Tidak ada favorit. Tombol favorit Jellyfin yang dulu ada di halaman detail sudah diganti penanda ini. `PlayedItems` Jellyfin tetap ditulis untuk centang judul yang berkasnya ada.

## Yang disimpan di SQLite

Semua state aplikasi, bukan di peramban:

| Tabel | Isi |
| --- | --- |
| `titles` | satu baris per judul: nama, jenis, tahun, poster, genre, id provider, sinopsis, `watched` |
| `episode_ticks` | centang per episode, kunci `(title_key, season, episode)` |
| `app_state` | satu baris: sesi Jellyfin, bahasa, penanda luring, device id |
| `removed_titles` | judul yang dilepas tangan, supaya tidak dipasang ulang oleh pemuatan pustaka |

Berkasnya di `~/.local/share/reelbase/reelbase.db` (ikut `XDG_DATA_HOME`), bisa dipindah dengan `REELBASE_DATA` atau `REELBASE_DB`. Hapus berkas itu untuk memulai dari nol; pustaka Jellyfin akan mengisi ulang katalog saat halaman dibuka.

Peramban tidak menyimpan apa pun. Hanya ada satu kunci `reelbase.track` yang dibaca sekali kalau katalog server masih kosong, untuk memindahkan katalog versi lama, lalu dihapus.

Centang judul yang berkasnya ada ditulis ke dua tempat: tabel `titles` dan `PlayedItems` Jellyfin. Yang tanpa berkas hanya ada di tabel.

## Keputusan yang disengaja: tanpa akun, tanpa autentikasi

Reelbase tidak punya akun sendiri. Tidak ada tabel pengguna, tidak ada kata sandi, tidak ada cookie sesi, tidak ada peran. Satu katalog, satu pembaca.

Ini pilihan, bukan kekurangan yang belum sempat dikerjakan.

**Siapa yang masuk.** Tidak ada yang perlu masuk. Aplikasi memakai akun Jellyfin yang dibuat `install.sh`, disimpan di `public/reelbase.config.json`, dan masuk sendiri saat halaman dibuka. Halaman `#/hubungkan` hanya untuk mengganti server atau akun, bukan gerbang yang harus dilewati.

Katalog di SQLite tidak ikut hilang saat Jellyfin mati, tapi halaman Film, TV, dan Anime tetap menampilkan galat "Server Jellyfin tidak menjawab", karena halaman itu menunggu pustaka selesai dimuat sebelum membaca katalog. Batas ini belum diperbaiki.

**Kenapa.** Reelbase adalah lapisan pribadi di atas satu server Jellyfin di satu mesin. Autentikasi di sini hanya akan menambah satu kata sandi untuk dibagikan ke diri sendiri, dan satu sesi lagi untuk kedaluwarsa. Jellyfin sudah memegang akun yang sebenarnya; tokennya yang dipakai, dan token itu bisa dicabut dari dasbor Jellyfin kapan saja.

**Batas kepercayaan.** Endpoint `/api/state` dan `/api/catalog` menerima permintaan dari apa pun yang bisa mencapai port 5200. Tidak ada pemeriksaan asal, tidak ada pembatas laju, tidak ada catatan akses. Server hanya listen di `127.0.0.1`, dan satu-satunya jalan masuk dari luar adalah Tailscale Serve. Artinya:

| Yang bisa mencapai port | Yang bisa dilakukan |
| --- | --- |
| Proses di mesin ini | Membaca token Jellyfin, menulis ulang katalog |
| Anggota tailnet lewat `svc:reelbase` | Sama, selama Serve meneruskan permintaan |
| Internet | Tidak bisa, port tidak terbuka |

Konsekuensinya diterima dengan sadar: siapa pun yang sudah bisa masuk ke mesin ini atau ke tailnet ini sudah memegang hal yang lebih berharga daripada daftar tontonan. Menambah autentikasi di aplikasi tidak menutup jalan masuk itu, hanya memindahkannya satu lapis.

**Yang tidak ada karena keputusan yang sama.** Tidak ada CSRF token, tidak ada pembatas laju, tidak ada log audit, tidak ada peran atau izin, tidak ada akun kedua. Kalau suatu saat Reelbase dibuka ke lebih dari satu orang, tiga hal ini harus ditambahkan lebih dulu, dan itu berarti desain ulang, bukan tambalan.

**Kalau ingin mengunci.** Taruh di belakang reverse proxy yang meminta autentikasi, misalnya `oauth2-proxy` atau basic auth di Caddy. Reelbase tidak perlu diubah: ia tidak memeriksa header apa pun, jadi proxy bebas menambahkannya.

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
| `src/App.tsx` | Rute hash, halaman Discovery, film/tv/anime, cari per seksi, judul, tanpa-berkas, hubungkan |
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
