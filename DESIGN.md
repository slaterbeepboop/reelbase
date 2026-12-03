# Reelbase design

## Masalah yang harus dijawab

Netflix punya satu asumsi yang tidak berlaku di sini: semua yang terlihat bisa diputar. Reelbase
adalah lapisan di atas Jellyfin, jadi sebagian judul yang dilacak justru **tidak** ada di disk. Dua
hal yang sering dicampur jadi satu daftar:

| Konsep | Pertanyaan yang dijawab | Sumbernya |
| --- | --- | --- |
| Katalog | Judul apa saja yang saya lacak? | SQLite di mesin ini |
| Tersedia | Berkasnya ada di Jellyfin sekarang? | Pustaka Jellyfin |

## Keputusan

**Katalog adalah tempat. Ketersediaan adalah sifat. Centang adalah keadaan.**

Satu asumsi yang menopang semuanya:

> Semua yang ada di pustaka Jellyfin sudah dilacak di Reelbase. Yang dilacak di Reelbase belum tentu
> ada di Jellyfin.

Saat pustaka dimuat, setiap judul disalin masuk ke katalog. Judul yang ditandai dari pencarian masuk
tanpa menunggu berkas. Sebaliknya, judul di Jellyfin yang tidak ada di katalog tidak pernah muncul:
tidak ada halaman yang membacanya.

Akibatnya:

- Halaman Film, TV, dan Anime membaca katalog, bukan pustaka. Katalognya satu, di server, jadi semua
  perangkat melihat daftar yang sama.
- Setiap kartu membawa dua penanda: cloud coret kalau berkasnya tidak ada, dan centang untuk sudah
  ditonton.
- Kartu tanpa berkas tidak punya tombol putar. Yang tersisa hanya centang, dan centang itu tetap
  bekerja karena disimpan di katalog.
- Ketersediaan tidak pernah disimpan. Berkas yang muncul belakangan langsung membuat kartu yang sama
  bisa diputar, tanpa menyentuh katalog.

## Tempat penyimpanan

Tidak ada yang disimpan di peramban. Satu berkas SQLite di mesin ini memegang seluruh state:

| Tabel | Isi |
| --- | --- |
| `titles` | satu baris per judul yang dilacak, termasuk `watched` |
| `episode_ticks` | centang per episode, kunci `(title_key, season, episode)` |
| `app_state` | sesi Jellyfin, bahasa, penanda luring, device id |
| `removed_titles` | judul yang dilepas tangan, supaya tidak dipasang ulang oleh pemuatan pustaka |

Alasannya bukan kerapian. Judul yang dilacak tanpa berkas tidak ada di Jellyfin, jadi SQLite satu-satunya
salinannya: harus tahan terhadap data situs yang dibersihkan, dan harus terlihat dari ponsel. Sesi ikut
di sana supaya perangkat kedua tidak perlu memasukkan sandi lagi.

Ditulis lewat `node:sqlite` bawaan Node, tanpa ORM dan tanpa alat migrasi. Katalog dikirim utuh karena
isinya kecil dan seluruhnya milik pembaca; sisanya dikirim sebagai tambalan, supaya mengganti bahasa
tidak menulis ulang tabel judul.

Peramban hanya menyimpan satu kunci lama, `reelbase.track`, yang dibaca sekali saat katalog server masih
kosong, lalu dihapus.

## Dua penanda

| Penanda | Arti | Disimpan di |
| --- | --- | --- |
| Putar / cloud coret | Berkasnya ada di Jellyfin atau tidak | Dibaca dari pustaka, tidak disimpan |
| Centang | Sudah ditonton atau belum | Katalog, per judul dan per episode |

Centang per episode memakai kunci `musim:episode`. Kalau katalog belum punya jawaban untuk episode
itu, nilai dari server yang dipakai. Begitu kamu menekan centangnya, jawaban katalog yang menang.

Berkas yang tidak ada tidak punya baris episode di server, jadi daftar episodenya datang dari TMDb
dan hanya berisi nomor, judul, dan sinopsis. Yang bisa dikerjakan di sana hanya mencentang.

## Sumber data

| Isi | Sumber | Kenapa |
| --- | --- | --- |
| Pustaka lokal, progres, episode | Jellyfin | Satu-satunya sumber kebenaran soal berkas |
| Katalog film dan serial, sinopsis, poster | TMDb lewat `Items/RemoteSearch` milik Jellyfin | Server sudah punya kuncinya, tidak perlu kunci sendiri |
| Katalog anime, cast, genre | AniDB lewat plugin | Metadata anime jauh lebih akurat daripada TMDb |
| Daftar episode judul tanpa berkas | TMDb | Server tidak punya baris untuk judul yang belum dipindai |
| Trailer | TMDb, butuh `tmdbApiKey` di config | Jellyfin 12.4 tidak lagi mengambil trailer |

Anime dikenali dari genre `Anime`, genre `Animation` dengan negara Jepang, atau folder induk
bernama `Anime`.

## Bahasa metadata

Tombol EN/ID hanya mengubah teks yang datang dari sumber luar: sinopsis, genre, dan teks episode.
Judul tetap nama yang disimpan Jellyfin, karena rute `#/judul/<id>` dan semua rail memakai nama itu.

| Sumber | Bahasa yang ada | Akibatnya |
| --- | --- | --- |
| TMDb | Inggris dan Indonesia, untuk film, serial, dan sebagian anime | Satu-satunya sumber yang bisa menjawab ID |
| AniList | Inggris saja, plus judul romaji dan Jepang | Anime tanpa id TMDb jatuh ke Inggris |
| AniDB (plugin Jellyfin) | Inggris saja | Judul dan sinopsis di pustaka tidak ikut tombol bahasa |

AniList tidak punya parameter bahasa sama sekali: `Media.description` hanya menerima `asHtml`, dan
`MediaTitle` hanya berisi `romaji`, `english`, `native`, `userPreferred`. Di AniDB, opsi
`TitlePreference` cuma `JapaneseRomaji`, `Japanese`, dan `Localized`, dan `Localized` berarti judul
resmi Inggris, bukan mengikuti bahasa klien.

Karena itu `src/meta.ts` mencoba TMDb lebih dulu untuk anime juga, lalu memakai AniList sebagai
cadangan saat judulnya tidak punya id TMDb. Teks episode anime pun dari TMDb, sebab AniList tidak
menyimpan episode. Batasan ini sengaja tidak pernah ditampilkan di antarmuka: pembaca tidak perlu
tahu sumber mana yang kebetulan tidak punya terjemahan.

Jadi anime yang punya id TMDb berganti seperti film dan serial: sinopsis, genre, dan teks episode
ikut tombol bahasa. Yang tetap sama hanya judulnya, sama seperti semua judul lain. Anime tanpa id
TMDb, yang hanya bisa dijawab AniList, turun ke Inggris untuk teks luar itu.

## Permukaan

**Discovery** (`#/`). Belum ada isinya. Halaman ini sengaja kosong supaya navigasi punya tujuan yang
jujur, bukan tombol yang tidak melakukan apa-apa.

**Film / TV / Anime** (`#/film`, `#/tv`, `#/anime`). Katalog yang disaring per jenis. Saringan
Semua / Tersedia / Belum ada dihitung dari pustaka, jadi angkanya berubah begitu berkas ditambahkan
atau dihapus.

**Cari** (`#/<jenis>/cari?q=...`). Kolom di header, hasil di halaman sendiri, dan pencariannya
terkurung di jenis tempat ia dimulai: dari Anime hanya anime yang kembali, dan nav tetap menyala di
Anime selama hasilnya tampil. Dari Discovery, `#/cari?q=...` mencari film dan serial sekaligus.

Sumbernya `Items/RemoteSearch` milik Jellyfin, jadi TMDb dan AniDB. Setiap hasil membawa penanda
ketersediaan dan penanda katalog. Menekan penanda katalog menambahkan judul ke Reelbase; penanda itu
hanya menambah, karena melepas dilakukan di halaman detail.

**Detail berberkas** (`#/judul/<id>`). Backdrop, poster, sinopsis, trailer, pemain, tab musim, daftar
episode, tombol putar, tombol penanda, dan centang. Tombol penanda di sini dua arah: melepas judul
dari katalog, dan melepasnya meninggalkan tombstone supaya pemuatan pustaka berikutnya tidak
memasangnya kembali.

**Detail tanpa berkas** (`#/katalog/<kunci>?n=<nama>`). Judul yang dilacak tapi tidak ada di server.
Episodenya dari TMDb, tanpa thumbnail, tanpa tombol putar, hanya centang dan tombol lepas.

## Kartu dan hover

Semua kartu potret 2:3, film dan serial termasuk. Poster dari TMDb dan AniDB hampir selalu potret,
dan memotongnya jadi 16:9 membuang separuh wajah. Seragam juga membuat galeri terbaca sebagai satu
dinding, bukan campuran bentuk.

Saat kursor di atas kartu (hanya perangkat berpenunjuk, `@media (hover: hover)`), kartu membesar
1,055x, terangkat dengan bayangan, dan panel muncul di bawahnya: judul dan baris meta. Judul ada di
panel karena poster sering tidak terbaca di ukuran kartu. Grid diberi padding supaya skala serta
bayangannya tidak terpotong.

Penanda ada di sudut kiri atas, bukan di panel: putar atau cloud coret, lalu centang. Penanda
katalog hanya muncul di kartu hasil pencarian, tempat menambah masuk akal, dan hanya sebagai tombol
saat judulnya belum dilacak. Judul yang sudah dilacak menampilkan penanda penuh tanpa aksi; melepas
dilakukan di halaman detail.

Kartu potret menyembunyikan baris meta di panel hover: di lebar 122 sampai 172px, judul dua baris
sudah memenuhi setengah gambar.

Tidak ada cuplikan video otomatis: itu memaksa transcoding dan mengganggu. Di layar sentuh tidak ada
hover. Ketuk kartu membuka detail, dan semua aksi ada di sana.

## Dial

ENERGY 2 / RHYTHM 3 / MOTION 2. Gelap karena isinya gambar bergerak di ruang gelap, bukan karena
"terlihat teknologi". Aksen film `#ff5a3c`, aksen anime `#7de2c3`, sisanya netral.

## Tanpa akun

Reelbase tidak punya akun sendiri. Tidak ada tabel pengguna, tidak ada kata sandi, tidak ada cookie
sesi, tidak ada peran. Satu katalog, satu pembaca.

**Kenapa.** Ini lapisan pribadi di atas satu server Jellyfin di satu mesin. Autentikasi di sini
hanya menambah satu kata sandi untuk dibagikan ke diri sendiri, dan satu sesi lagi yang bisa
kedaluwarsa. Jellyfin sudah memegang akun yang sebenarnya. Yang dipakai Reelbase adalah token akun
itu, disimpan di baris `app_state`, dan bisa dicabut dari dasbor Jellyfin kapan saja.

**Batas kepercayaan.** `/api/state` dan `/api/catalog` menerima permintaan dari apa pun yang bisa
mencapai port 5200: tanpa pemeriksaan asal, tanpa pembatas laju, tanpa log akses. Server listen di
`127.0.0.1`; satu-satunya jalan masuk dari luar adalah Tailscale Serve.

| Yang bisa mencapai port | Yang bisa dilakukan |
| --- | --- |
| Proses di mesin ini | Membaca token Jellyfin, menulis ulang katalog |
| Anggota tailnet lewat `svc:reelbase` | Sama |
| Internet | Tidak bisa, port tidak terbuka |

Konsekuensinya diterima sadar: siapa pun yang sudah bisa masuk ke mesin ini atau ke tailnet ini
sudah memegang hal yang lebih berharga daripada daftar tontonan. Menambah autentikasi di aplikasi
tidak menutup jalan masuk itu, hanya memindahkannya satu lapis.

**Akibatnya pada kode.** Tidak ada CSRF token, pembatas laju, log audit, peran, atau izin. Kalau
Reelbase suatu saat dibuka untuk lebih dari satu orang, ketiganya harus ditambahkan lebih dulu, dan
itu desain ulang, bukan tambalan.

**Kalau ingin mengunci.** Taruh di belakang reverse proxy yang meminta autentikasi, misalnya
`oauth2-proxy` atau basic auth di Caddy. Reelbase tidak memeriksa header apa pun, jadi proxy bebas
menambahkannya tanpa perubahan di sini.

## Yang sengaja tidak dibuat

- Pemutar video sendiri. Transcoding, subtitle, dan progres tetap di Jellyfin.
- Akun kedua. Satu katalog, satu pembaca.
- Favorit Jellyfin. Dulu ada tombolnya di halaman detail, sekarang diganti penanda katalog; `PlayedItems` tetap ditulis untuk centang judul yang berkasnya ada.
- Autentikasi di aplikasi. Lihat bagian "Tanpa akun": batasnya ada di port dan tailnet, bukan di sini.
- Halaman Discovery. Navnya ada, isinya belum.
- Skor atau ulasan yang tidak punya sumber.
- Data contoh. Kalau kosong, tampil keadaan kosong yang menjelaskan cara mengisinya.
