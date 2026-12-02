import type { Item } from './types'

/**
 * Demo library. Every title, synopsis and image here is invented so the layout
 * can be reviewed without a server; the UI labels the whole set as sample data.
 * Real Jellyfin mode never reads this file.
 */
type Seed = {
  id: string
  name: string
  type: 'Movie' | 'Series'
  year: number
  minutes: number
  genres: string[]
  country: string
  rating: number
  overview: string
  art: [string, string]
  seasons?: { episodes: number; minutes: number }[]
  progress?: number
  played?: boolean
  favorite?: boolean
}

const seeds: Seed[] = [
  {
    id: 'smp-01',
    name: 'Selat Terakhir',
    type: 'Movie',
    year: 2024,
    minutes: 118,
    genres: ['Drama', 'Thriller'],
    country: 'Indonesia',
    rating: 7.4,
    overview:
      'Seorang nakhoda feri tua menolak menyerahkan rutenya ke perusahaan baru. Satu malam badai memaksa dia memilih antara jadwal dan penumpang.',
    art: ['#2b3a55', '#0d1119'],
  },
  {
    id: 'smp-02',
    name: 'Kota Tanpa Jendela',
    type: 'Movie',
    year: 2023,
    minutes: 96,
    genres: ['Mystery', 'Drama'],
    country: 'Indonesia',
    rating: 7.9,
    overview:
      'Penjaga arsip kota menemukan foto-foto bangunan yang tidak pernah dibangun. Pencariannya membuka daftar nama yang sudah lama dihapus.',
    art: ['#3d2a3f', '#120b16'],
  },
  {
    id: 'smp-03',
    name: 'Rambu Terakhir',
    type: 'Movie',
    year: 2025,
    minutes: 104,
    genres: ['Action', 'Crime'],
    country: 'Indonesia',
    rating: 6.8,
    overview:
      'Kurir barang ilegal di jalur selatan berhenti di satu pos yang salah, dan seluruh rantai pengirimannya runtuh dalam satu malam.',
    art: ['#4a2320', '#140a09'],
  },
  {
    id: 'smp-04',
    name: 'Hujan Bulan Juni',
    type: 'Series',
    year: 2024,
    minutes: 46,
    genres: ['Drama', 'Romance'],
    country: 'Indonesia',
    rating: 7.6,
    overview:
      'Dua peneliti cuaca mengukur musim yang bergeser di satu kota kecil, dan mengukur juga hal yang tidak mereka bicarakan selama sepuluh tahun.',
    art: ['#1f3f3a', '#0a1512'],
    seasons: [{ episodes: 8, minutes: 46 }],
    progress: 0.42,
  },
  {
    id: 'smp-05',
    name: 'Dapur Malam',
    type: 'Series',
    year: 2023,
    minutes: 38,
    genres: ['Comedy', 'Drama'],
    country: 'Indonesia',
    rating: 8.1,
    overview:
      'Restoran yang hanya buka pukul sebelas malam sampai subuh. Tiap episode satu tamu, satu pesanan, dan satu cerita yang tidak selesai di meja.',
    art: ['#4a3a1c', '#151007'],
    seasons: [
      { episodes: 10, minutes: 38 },
      { episodes: 10, minutes: 38 },
    ],
    progress: 0.18,
  },
  {
    id: 'smp-06',
    name: 'Arsip 1998',
    type: 'Series',
    year: 2025,
    minutes: 52,
    genres: ['Mystery', 'History'],
    country: 'Indonesia',
    rating: 8.4,
    overview:
      'Seorang jurnalis memindahkan kaset wawancara lama ke arsip digital dan menemukan satu suara yang tidak pernah muncul di berita.',
    art: ['#2a2f3f', '#0b0d13'],
    seasons: [{ episodes: 6, minutes: 52 }],
    played: true,
  },
  {
    id: 'smp-07',
    name: 'Pulau Kecil, Sinyal Kuat',
    type: 'Movie',
    year: 2022,
    minutes: 88,
    genres: ['Documentary'],
    country: 'Indonesia',
    rating: 7.2,
    overview:
      'Tiga keluarga di pulau berpenduduk empat puluh orang memasang satu menara sinyal sendiri, lalu menghadapi apa yang datang setelahnya.',
    art: ['#20404a', '#08131a'],
  },
  {
    id: 'smp-08',
    name: 'Roda Gigi',
    type: 'Series',
    year: 2024,
    minutes: 44,
    genres: ['Thriller', 'Crime'],
    country: 'Indonesia',
    rating: 7.7,
    overview:
      'Bengkel sepeda di pinggir jalan menjadi titik temu dua sindikat yang sama-sama merasa berhak atas satu kotak sparepart.',
    art: ['#3f2c1e', '#120d08'],
    seasons: [{ episodes: 8, minutes: 44 }],
    favorite: true,
  },
  {
    id: 'smp-09',
    name: 'Langit Ketujuh',
    type: 'Movie',
    year: 2021,
    minutes: 132,
    genres: ['Sci-Fi', 'Drama'],
    country: 'Indonesia',
    rating: 8.0,
    overview:
      'Operator stasiun cuaca orbit mengirim laporan terakhir sebelum kontaknya putus, dan laporan itu dibaca ulang dua puluh tahun kemudian.',
    art: ['#262c4a', '#0a0c18'],
  },
  {
    id: 'smp-10',
    name: 'Toko Buku Tepi Rel',
    type: 'Series',
    year: 2022,
    minutes: 32,
    genres: ['Drama', 'Comedy'],
    country: 'Indonesia',
    rating: 8.3,
    overview:
      'Toko buku yang berdiri tiga meter dari jalur kereta, dan pelanggan yang datang hanya saat kereta lewat.',
    art: ['#37432a', '#0d1109'],
    seasons: [{ episodes: 12, minutes: 32 }],
  },
  {
    id: 'smp-11',
    name: 'Kembang Api Tahun Baru',
    type: 'Anime',
    year: 2024,
    minutes: 24,
    genres: ['Anime', 'Drama', 'Romance'],
    country: 'Japan',
    rating: 8.6,
    overview:
      'Dua siswa yang berjanji bertemu di festival yang sama tiap tahun, dan satu tahun yang tidak pernah mereka hitung.',
    art: ['#3b2452', '#0f0a1a'],
    seasons: [
      { episodes: 12, minutes: 24 },
      { episodes: 12, minutes: 24 },
    ],
    progress: 0.63,
  } as unknown as Seed,
  {
    id: 'smp-12',
    name: 'Gudang Senjata Utara',
    type: 'Series',
    year: 2023,
    minutes: 24,
    genres: ['Anime', 'Action', 'Fantasy'],
    country: 'Japan',
    rating: 8.2,
    overview:
      'Pandai besi muda mewarisi gudang senjata yang hanya mau menerima pesanan dari orang yang sudah mati.',
    art: ['#4a2b2b', '#150a0a'],
    seasons: [{ episodes: 13, minutes: 24 }],
    played: true,
  } as unknown as Seed,
  {
    id: 'smp-13',
    name: 'Sore di Kelas 2-B',
    type: 'Series',
    year: 2025,
    minutes: 24,
    genres: ['Anime', 'Slice of Life', 'Comedy'],
    country: 'Japan',
    rating: 8.8,
    overview:
      'Satu kelas, satu jendela, dan jam pelajaran terakhir yang selalu terasa lebih panjang dari seharusnya.',
    art: ['#254a52', '#091419'],
    seasons: [{ episodes: 12, minutes: 24 }],
    progress: 0.05,
  } as unknown as Seed,
  {
    id: 'smp-14',
    name: 'Kotak Musik Tanpa Nama',
    type: 'Movie',
    year: 2023,
    minutes: 111,
    genres: ['Anime', 'Mystery', 'Fantasy'],
    country: 'Japan',
    rating: 8.5,
    overview:
      'Kotak musik yang memutar satu lagu untuk setiap orang yang menyentuhnya, dan satu lagu yang tidak pernah selesai.',
    art: ['#402a52', '#100a19'],
  } as unknown as Seed,
  {
    id: 'smp-15',
    name: 'Peta Jalur Malam',
    type: 'Series',
    year: 2024,
    minutes: 24,
    genres: ['Anime', 'Adventure', 'Sci-Fi'],
    country: 'Japan',
    rating: 8.1,
    overview:
      'Kurir peta yang menghafal setiap jalan tanpa lampu, dan kota yang setiap malam menambah satu jalur baru.',
    art: ['#1f3a4f', '#080f16'],
    seasons: [
      { episodes: 12, minutes: 24 },
      { episodes: 12, minutes: 24 },
      { episodes: 12, minutes: 24 },
    ],
    favorite: true,
  } as unknown as Seed,
  {
    id: 'smp-16',
    name: 'Pelajaran Renang',
    type: 'Movie',
    year: 2020,
    minutes: 92,
    genres: ['Drama', 'Family'],
    country: 'Indonesia',
    rating: 7.1,
    overview:
      'Seorang ayah mengajari anaknya berenang di sungai yang sama tempat dia dulu belajar, sebelum sungai itu berubah.',
    art: ['#1e3a3f', '#071012'],
  },
]

const seriesEps = (seed: Seed, index: number, season: number) => {
  const count = seed.seasons?.[index]?.episodes ?? 0
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1
    return {
      Id: `${seed.id}-s${season}e${n}`,
      Name: `${seed.name} · ${n}`,
      Type: 'Episode' as const,
      SeriesName: seed.name,
      ParentIndexNumber: season,
      IndexNumber: n,
      RunTimeTicks: (seed.seasons?.[index]?.minutes ?? seed.minutes) * 60 * 10_000_000,
      Overview: `Episode contoh ${n} dari musim ${season}.`,
      Sample: { art: seed.art },
      UserData: {
        Played: seed.progress !== undefined && season === 1 && n <= Math.floor(count * seed.progress),
      },
    }
  })
}

export const SAMPLE_ITEMS: Item[] = seeds.map((seed) => {
  const isSeries = seed.type === 'Series'
  return {
    Id: seed.id,
    Name: seed.name,
    Type: isSeries ? 'Series' : 'Movie',
    Overview: seed.overview,
    ProductionYear: seed.year,
    RunTimeTicks: seed.minutes * 60 * 10_000_000,
    Genres: seed.genres,
    ProductionLocations: [seed.country],
    CommunityRating: seed.rating,
    OfficialRating: seed.genres.includes('Anime') ? '13+' : '17+',
    ChildCount: isSeries ? seed.seasons?.reduce((a, s) => a + s.episodes, 0) : undefined,
    ImageTags: {},
    UserData: {
      PlayedPercentage: seed.progress !== undefined ? seed.progress * 100 : undefined,
      Played: seed.played,
      IsFavorite: seed.favorite,
    },
    Sample: { art: seed.art },
  }
})

export const sampleEpisodes = (itemId: string): Item[] => {
  const seed = seeds.find((s) => s.id === itemId)
  if (!seed?.seasons) return []
  return seed.seasons.flatMap((_, i) => seriesEps(seed, i, i + 1))
}

export const sampleSeasonCount = (itemId: string) => {
  const seed = seeds.find((s) => s.id === itemId)
  return seed?.seasons?.length ?? 0
}
