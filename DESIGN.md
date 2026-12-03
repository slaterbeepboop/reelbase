# Reelbase design

## Masalah yang harus dijawab

Netflix punya satu asumsi yang tidak berlaku di sini: semua yang terlihat bisa diputar. Reelbase
adalah lapisan di atas Jellyfin, jadi sebagian besar judul yang menarik justru **tidak** ada di
disk. Empat hal yang sering dicampur jadi satu daftar:

| Konsep | Pertanyaan yang dijawab |
| --- | --- |
| Tersedia | Apakah berkasnya ada di Jellyfin sekarang? |
| Track | Apa niat saya terhadap judul ini? |
| Jelajah | Apa yang ada di dunia luar? |
| Cari | Judul apa yang saya maksud? |

## Keputusan

**Ketersediaan adalah sifat, bukan tempat. Track adalah tempat. Jelajah adalah tempat. Cari adalah
kata kerja.**

Akibatnya:

- Setiap kartu, di permukaan mana pun, membawa status ketersediaan. Tidak ada tab "belum ada".
- Tiga tujuan navigasi saja: **Perpustakaan**, **Jelajah**, **Daftar**. Pencarian adalah kolom di
  header, bukan halaman keempat.
- Tombol putar hanya ada kalau berkasnya ada. Kalau tidak, aksi yang tersedia adalah menambah ke
  Daftar, bukan tombol mati.
- Daftar menyimpan salinan data (nama, tahun, poster, genre), jadi judul yang belum tersedia tetap
  tampil utuh walau server belum pernah melihatnya.

## Tiga status ketersediaan

| Status | Arti | Aksi utama |
| --- | --- | --- |
| `tersedia` | Semua episode ada (film: berkasnya ada) | Putar |
| `sebagian` | Sebagian episode ada | Putar yang ada, tandai sisanya |
| `belum` | Tidak ada di Jellyfin | Tambah ke Daftar |

Badge ditulis sebagai teks, bukan hanya warna, karena warna saja tidak terbaca oleh semua orang.

## Sumber data

| Isi | Sumber | Kenapa |
| --- | --- | --- |
| Pustaka lokal, progres, favorit, episode | Jellyfin | Satu-satunya sumber kebenaran soal berkas |
| Katalog film dan serial, sinopsis, poster | TMDb lewat `Items/RemoteSearch` milik Jellyfin | Server sudah punya kuncinya, tidak perlu kunci sendiri |
| Katalog anime, cast, genre | AniDB lewat plugin | Metadata anime jauh lebih akurat daripada TMDb |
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

**Perpustakaan** (`#/`). Yang bisa diputar sekarang. Billboard mengambil judul dengan progres
terakhir, kalau tidak ada maka judul terbaru. Rail: Lanjut tonton, Film, Serial, Anime, lalu genre.

**Jelajah** (`#/jelajah`). Katalog TMDb dan AniDB. Setiap kartu membawa badge ketersediaan. Hasil
yang sudah ada di Jellyfin langsung bisa diputar dari sini. Halaman ini kosong sampai ada kata
kunci, dan keadaan kosongnya menjelaskan itu.

**Daftar** (`#/daftar`). Niat saya: Sedang ditonton, Tonton nanti, Selesai. Campuran judul tersedia
dan tidak. Setiap baris menyebut statusnya.

**Detail** (`#/judul/<kunci>`). Backdrop, poster, sinopsis, trailer (kalau ada kunci TMDb), cast,
studio, genre, status ketersediaan, tombol putar kalau berkasnya ada, tombol track selalu ada.
Serial menampilkan tab musim dan daftar episode dengan penanda mana yang sudah ada di server.

## Kartu dan hover

Semua kartu potret 2:3, film dan serial termasuk. Poster dari TMDb dan AniDB hampir selalu potret,
dan memotongnya jadi 16:9 membuang separuh wajah. Seragam juga membuat galeri terbaca sebagai satu
dinding, bukan campuran bentuk.

Saat kursor di atas kartu (hanya perangkat berpenunjuk, `@media (hover: hover)`), kartu membesar
1,055x, terangkat dengan bayangan, dan panel muncul di bawahnya: judul, baris meta, lalu tombol
putar, tandai, dan detail. Judul ada di panel karena poster sering tidak terbaca di ukuran kartu.
Rail diberi padding atas dan bawah supaya skala serta bayangannya tidak terpotong oleh scroll.

Kartu potret menyembunyikan baris meta di panel hover: di lebar 122 sampai 172px, judul dua baris
dan tiga tombol sudah memenuhi setengah gambar.

Tidak ada cuplikan video otomatis: itu memaksa transcoding dan mengganggu. Di layar sentuh tidak ada
hover. Ketuk kartu membuka detail, dan semua aksi ada di sana.

## Dial

ENERGY 2 / RHYTHM 3 / MOTION 2. Gelap karena isinya gambar bergerak di ruang gelap, bukan karena
"terlihat teknologi". Aksen film `#ff5a3c`, aksen anime `#7de2c3`, sisanya netral.

## Yang sengaja tidak dibuat

- Pemutar video sendiri. Transcoding, subtitle, dan progres tetap di Jellyfin.
- Sinkronisasi daftar ke server. Daftar hidup di browser; favorit dan status tonton tetap di Jellyfin.
- Skor atau ulasan yang tidak punya sumber.
- Data contoh. Kalau kosong, tampil keadaan kosong yang menjelaskan cara mengisinya.
