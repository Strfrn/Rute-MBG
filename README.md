# Optimasi rute MBG

Aplikasi visualisasi perbandingan algoritma DFS Awal dan DFS Ubahan (optimasi di dalam fungsi dfs yang sama) untuk penentuan rute distribusi Makan Bergizi Gratis dari SPPG Cinere 2 Depok ke 10 sekolah sekitar.

## Fitur utama

- Visualisasi dua mode melalui tab Graf 2D dan Peta OpenStreetMap
- Pemilihan jumlah lokasi `N = 4` hingga `N = 11` (1 SPPG dan maksimal 10 sekolah)
- Mode eksekusi `Instant` dan `Animated` dengan jejak pencarian DFS yang memudar serta pembaruan metrik langsung
- Kendala blokade jalan interaktif dengan penghitungan rute memutar otomatis menggunakan graf jalan lokal (`roads-local.json`)
- Simulasi kendaraan pengantar yang berjalan di atas jaringan jalan raya dengan pengatur kecepatan `5` sampai `80 km/h` (default `21 km/h`)
- Navigasi langkah per tujuan (`Prev`, `Next`, `Semua`) dan pemecahan warna garis 50/50 saat dua ruas melewati jalan yang sama

## Prasyarat

- Node.js versi 18 atau lebih baru (termasuk `npm`)
- Browser modern untuk membuka antarmuka web dan memuat peta OpenStreetMap

## Cara menjalankan

Jalankan perintah berikut dari direktori root proyek tanpa perlu memasang paket eksternal:

```bash
npm start
```

Atau gunakan mode pengembangan:

```bash
npm run dev
```

Setelah server aktif, buka `http://localhost:4173` di browser. Anda dapat mengubah port lewat variabel lingkungan `PORT`, misalnya `PORT=3000 npm start`.

## Menjalankan pengujian

Untuk memverifikasi kesamaan biaya optimal DFS Awal vs DFS Ubahan, kasus batas, dan jalur detour blokade jalan:

```bash
npm test
```

Untuk menjalankan benchmark perbandingan performa:

```bash
npm run benchmark
```

## Struktur berkas

- `index.html` halaman utama aplikasi dan kontrol simulasi
- `style.css` tata letak responsif bergaya Flat Design
- `app.js` pengatur status UI, animasi pencarian DFS, kontrol blokade, dan pergerakan mobil
- `tsp.js` implementasi algoritma `solveDfsAwal` dan `solveDfsUbahan`
- `data.js` daftar koordinat SPPG serta 10 sekolah, perhitungan Haversine, dan proyeksi graf 2D
- `canvas.js` perender graf 2D dan sprite kendaraan
- `map.js` integrasi peta Leaflet, perutean OSRM, garis split dua warna, dan overlay jalur DFS
- `roadRouter.js` modul graf jalan lokal berbasis Dijkstra untuk blokade dan jembatan detour mobil
- `roads-local.json` data graf jalan lokal area Cinere dan Pondok Labu
- `server.mjs` server HTTP statis bawaan Node.js untuk `npm start`
- `test.mjs` skrip pengujian otomatis
- `benchmark.mjs` skrip benchmark performa `DFS Awal` vs `DFS Ubahan`
