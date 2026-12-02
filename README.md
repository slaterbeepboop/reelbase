# Reelbase

Katalog untuk server Jellyfin: rail film dan serial ala Netflix, halaman judul anime dengan susunan musim dan episode ala Shokofin. Reelbase tidak memutar apa pun sendiri. Tombol putar membuka Jellyfin, jadi transcoding, subtitle, dan progres tetap diurus server.

## Menjalankan

```bash
./scripts/install.sh          # sekali jalan: Jellyfin, akun, library, kredensial app
npm install && npm run dev    # http://localhost:5199
```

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
| `src/App.tsx` | Rute hash, halaman beranda, browse, judul, daftar, cari, hubungkan |
| `src/jellyfin.ts` | Panggilan API Jellyfin dan pembentukan URL gambar serta tautan putar |
| `src/components.tsx` | Kartu, rail, grid, status kosong, deteksi anime |
| `src/sample.ts` | Pustaka contoh berlabel, dipakai saat server belum tersambung |
| `scripts/install.sh` | Setup sekali jalan |
| `docker-compose.yml` | Jellyfin beserta mount media |

## Anime

Jellyfin sendiri tidak punya konsep anime. Reelbase mengenali anime dari tiga tanda: genre `Anime`, genre `Animation` dengan negara produksi `Japan`, atau folder induk bernama `Anime` di path berkas. Kalau plugin Shokofin terpasang, genre dan metadata dari Shoko otomatis terpakai. Halaman judul anime menampilkan tab musim dan daftar episode berkode `M1·E03`, dengan penanda sudah ditonton yang menulis balik ke server.

## Mode contoh

Tanpa sambungan server, app menampilkan 16 judul fiktif dengan spanduk "Mode contoh" di atas. Semua judul, sinopsis, dan gambarnya dibuat untuk pratinjau tata letak, bukan data nyata.

## Catatan Jellyfin 12.4

`POST /Startup/User` menjawab 404 di build ini. Akun pertama dibuat Jellyfin sendiri saat `GET /Startup/User` dipanggil, tanpa sandi. `install.sh` memakai akun itu untuk masuk, lalu membuat akun aplikasi dengan sandi sendiri dan izin admin.
