# SELARAS 3.3 — Spesifikasi desain UI (untuk FigCraft)

Audiens: pejabat BOPPJ (eksekutif) + insinyur/teknisi, layar rapat 1366×768 (Zoom share) dan laptop 1440×900.
Pertanyaan inti: "Dengan tinggi dan jadwal GSW tertentu, sampai tahun berapa GSW 3.3 melindungi Cilincing–Marunda, dan siapa yang tetap tergenang?"

## Prinsip dari literatur

1. **Utamakan keluaran tradisional (luas, kedalaman, lokasi), baru ketidakpastian.** Pengambil keputusan menilai kedalaman/luas lebih berguna daripada probabilitas (EGU26-15153). Ketidakpastian tampil sebagai pita p17–p83 di sekitar angka utama, bukan layar tersendiri.
2. **Kurangi beban informasi; satu jawaban per layar.** Kebingungan muncul dari informasi berlebih, interpretasi kontra-intuitif, dan kompleksitas representasi (HESS 27:3351, 2023). Dashboard eksekutif menjawab 3 pertanyaan saja; detail ada di Map dan Data.
3. **Tunjukkan pendorong risiko dan ketidakpastiannya secara visual.** Contoh: SLR vs penurunan tanah vs tinggi tanggul (Cooper et al. 2022, *Earth's Future*, via ringkasan DOE).
4. **Pilihan visualisasi ketidakpastian mengubah keputusan.** Label status data (Nyata/Indikatif/Sintetis) wajib dekat angka, bukan hanya di legenda.
5. **Skenario lewat slider/preset**, aset kritis dapat dipilih untuk melihat dampak (Chen et al. 2024, arXiv 2403.18188).
6. **Antarmuka berbeda per peran pemangku kepentingan** (Underhill et al. 2026, Frontiers Env. Sci.). Karena itu ada 3 tampilan, bukan 1 layar padat.

## Token visual

Konsep: kosakata peta laut (hydrographic chart).

| Token | Siang (terang) | Malam (gelap) |
|---|---|---|
| surface-0 | #FBFCFC | #0F1B2A |
| surface-1 | #EEF3F6 | #16263A |
| surface-2 (air peta) | #DCE8EF | #1E3249 |
| ink | #13233A | #DCE6EE |
| ink-muted | #4F6274 | #93A6B8 |
| rule | #B8C7D3 | #2C415A |
| accent (magenta peta) | #B0247A | #E46BB0 |
| danger (terlimpas) | #C2362B | #F0685C |
| ok (aman) | #2F7D4F | #5FBF86 |

- Ramp kedalaman: 3 kelas biru (<0,3 / 0,3–1 / >1 m).
- Status:
  - Nyata = ok
  - Indikatif = kuning-oker
  - Sintetis = accent
  - Bentuk chip selalu disertai teks.
- Tipografi: Plus Jakarta Sans (variabel), satu keluarga, angka tabular. Skala 12/13/15/20/32/48 px. Sentence case, tanpa label huruf kapital semua.
- Radius: 6 px kontrol, 10 px panel. Tanpa bayangan berlapis; pemisah memakai garis `rule`.

## Navigasi global

Top bar 56 px berisi:
- Logo "SELARAS 3.3".
- Tab: **Ringkasan** | **Peta 3D** | **Data**.
- Pemilih skenario ringkas: SSP · persentil · tahun.
- Tombol tema Siang/Malam/Otomatis.
- Tautan Metode.

Di bawah top bar ada strip prototipe tipis: "Prototipe — DEM Sintetis, bukan untuk keputusan".

## Layar 1 — Ringkasan (dashboard eksekutif)

Tugas: jawab pertanyaan inti dalam 10 detik.

```
┌ top bar ─────────────────────────────────────────────────────────────┐
│ Kartu jawaban (lebar penuh):                                          │
│  "GSW 3.3 melindungi hingga 2047*"   [p17 2041 – p83 2055]            │
│  *dengan C₀ = … m, selesai 2030, SSP2-4.5 · status: Sintetis          │
├──────────────────────────────┬───────────────────────────────────────┤
│ Luas tergenang (ha)          │ Grafik: luas vs tahun 2026–2100       │
│ 2026 | 2050 | 2100           │  garis tanpa GSW vs dengan GSW,       │
│ angka besar + pita           │  pita p17–p83, garis vertikal tahun   │
│                              │  pertama F<0                          │
├──────────────┬───────────────┴──────────────┬────────────────────────┤
│ Bangunan     │ Ruas paling kritis           │ Peta mini (statis)     │
│ tergenang    │ (freeboard minimum, tahun    │ sorot area tergenang,  │
│ per kelas    │ terlimpas)                   │ klik → Peta 3D         │
├──────────────┴──────────────────────────────┴────────────────────────┤
│ Pendorong: SLR +0,59 m · penurunan −10 mm/thn median · pasut MHHW    │
└──────────────────────────────────────────────────────────────────────┘
```

- Pada kartu jawaban, angka adalah elemen paling berani di layar (48 px). Konteks dan status tampil di bawahnya.
- Bila struktur belum ada, layar kosong yang mengarahkan: "Belum ada ruas GSW. Gambar ruas di Peta 3D atau unggah structures.geojson."

## Layar 2 — Peta 3D (viewer)

Tugas: lihat di mana air masuk dan kapan.

```
┌ top bar ─────────────────────────────────────────────────────────────┐
│┌ kontrol 280 ┐┌──────────── Cesium ───────────────┐┌ inspektor 300 ┐│
││ Skenario    ││ [papan duga]                      ││ Klik sel/     ││
││ Penurunan ▸ ││  2050                              ││ bangunan →    ││
││ Struktur    ││  WL 0,62 m MSL ▮                   ││ Z_g, d, v,    ││
││ Lapisan ☑   ││                                    ││ status        ││
││  genangan   ││        peta + genangan + dinding   ││ Profil ▸      ││
││  bangunan   ││                                    ││               ││
││  sumber DEM ││  [legenda kedalaman kanan bawah]   ││               ││
│└─────────────┘└────────────────────────────────────┘└───────────────┘│
│ timeline 2026 ─────●──────── 2100   ▶  (tik dekade, penanda F<0)     │
└──────────────────────────────────────────────────────────────────────┘
```

- Panel kontrol dan inspektor dapat dilipat, sehingga peta bisa layar penuh untuk rapat.
- Mode bandingkan: pembagi vertikal di peta, label "Tanpa GSW | Dengan GSW".
- Timeline: tahun pertama terlimpas ditandai titik merah.

## Layar 3 — Data (tabel aset)

Tugas: periksa dan ekspor angka per aset.

Tab segmen: **Ruas struktur** | **Kelurahan** | **Bangunan** | **Dataset**.

| Ruas | Status | C₀ (m) | Selesai | v_s (mm/thn) | F 2050 | F min | Tahun F<0 |
|---|---|---|---|---|---|---|---|

- Kelurahan: luas tergenang, bangunan per kelas, penduduk (atau "belum ada data"), aoi_area_frac.
- Bangunan: virtualized list; filter kelas kedalaman, kelurahan; klik → terbang ke peta.
- Dataset: registri datasets.json (pemilik, lisensi, datum, epoch, status).
- Kolom angka rata kanan dan tabular. Header lengket. Sort per kolom.
- Ekspor CSV/GeoJSON untuk tampilan aktif.
- Baris kosong ditandai "tidak tercatat", bukan 0.

## Status sistem yang wajib didesain

Setiap layar perlu varian berikut: loading (skeleton), data absen (penduduk, struktur), error muat aset, layar sempit (≥1024, tablet 768), Siang dan Malam.

## Sumber

- HESS 27:3351 (2023): https://hess.copernicus.org/articles/27/3351/2023/hess-27-3351-2023.pdf
- EGU26-15153: https://meetingorganizer.copernicus.org/EGU26/EGU26-15153.html
- Cooper et al. 2022 (ringkasan DOE): https://eesm.science.energy.gov/research-highlights/navigating-complexities-flood-risk-information-design
- Chen et al. 2024: https://arxiv.org/pdf/2403.18188
- Underhill et al. 2026: https://www.frontiersin.org/journals/environmental-science/articles/10.3389/fenvs.2025.1724250/full
- GeoTwin (Ali 2025, U. Twente): https://essay.utwente.nl/fileshare/file/108659/GeoTwin-s3245780-Az%20Ali.pdf
