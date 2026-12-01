# Tiket SELARAS 3.3

Status: [ ] belum · [~] jalan · [x] selesai (setelah opus-reviewer PASS)
Waktu dalam WIB, Kamis 26 → Jumat 27 Nov 2026. Titik potong scope: 03.30 WIB.

---

## Gelombang 0 — Opus (19.30–20.15)

### [~] T00 Scaffold & kontrak — sesi utama
- Init repo, `pipeline/` (uv) dan `web/` (Vite + TS + vite-plugin-cesium, Vitest, Playwright).
- Salin `contracts/README.md`; buat JSON Schema untuk tide/slr/structures/datasets/methods + validator (`pipeline/pipeline/validate.py`, `web/src/core/contracts.ts`).
- Tetapkan AOI final (`contracts/aoi.geojson`) setelah cek garis pantai + trase.
- `METHODS.md` dari paket ini; `methods_export.py` → `methods.json`.
**Terima:** `npm run dev` menampilkan globe di AOI; `uv run pytest` dan `npm test` hijau (tes kosong boleh).

**Tugas Akmal paralel:** cek cakupan DTM 1,5 m sampai pesisir Cilincing; unduh dataset InSAR (4TU) dan UHSLC 161 per jam ke `pipeline/raw/`; digitasi struktur (T06); kabari Pak Ruli.

---

## Gelombang 1 — paralel (20.15–23.15)

### [x] T01 DEM → grid (sonnet-data)
- Input: DTM 1,5 m (fallback DEMNAS, label kualitas). Reproyeksi EPSG:32748, resample 10 m (rata-rata), ikat ke MSL Jakarta dengan offset dari titik ikat (catat nilai & sumber di header; jika belum ada, offset = parameter dengan status "Sintetis").
- Output: `dem.bin/.json`, `sea.bin/.json` (laut terbuka dari garis pantai OSM + DEM < 0 yang terhubung ke tepi laut AOI).
- Terrain untuk Cesium: quantized-mesh dari DTM resolusi asli (ctb-tile atau setara) ke `terrain/`. **Ditunda**: ctb-tile tidak terpasang; scene memakai ellipsoid.
**Terima:** header valid; nodata < 5% darat; statistik elevasi dicetak; `sea.bin` terhubung ke tepi utara.

### [x] T02 Pasut (sonnet-data)
- UHSLC Research Quality stasiun 161 per jam. `utide.solve` (lat stasiun), konstituen otomatis.
- Formzahl → `tide_type`; MSL periode 1995–2014 jika tersedia (catat offset bila tidak); MHHW, MHWS, LAT, HAT (HAT/LAT dari prediksi 19 tahun).
**Terima:** `tide.json` valid; rentang rekaman & jumlah jam valid dicetak; K1, O1, M2, S2 ada.

### [ ] T03 Kenaikan muka laut (sonnet-data)
- AR6 regional (Zenodo 10.5281/zenodo.5914710), set **tanpa background VLM**; titik grid/tide-gauge terdekat AOI.
- SSP1-2.6, 2-4.5, 5-8.5; p17/p50/p83; 2020–2100 per dekade.
**Terima:** `slr.json` valid; nilai p50 2100 dibandingkan manual dengan NASA Sea Level Projection Tool di titik yang sama (tulis hasilnya di laporan).

### [x] T04 Penurunan tanah (sonnet-data)
- Dataset Lapadat & Hanssen (4TU): komponen Up + varians → grid 10 m (IDW/kriging sederhana, radius terbatas).
- Sel tanpa data: zona cadangan dari batas kelurahan dengan median kecepatan titik di zona; tandai di `vel_status` (header) dan laporan.
**Terima:** `vel.bin`, `vel_sigma.bin` valid; % cakupan langsung vs isian dicetak; tanda negatif = turun.

### [ ] T05 Bangunan & penduduk (sonnet-data)
- Footprint DKI (milik Akmal) + OSM/Overture untuk sisanya, clip AOI. Tinggi: atribut jika ada, else default per lantai (catat).
- `z0_cm` dari dem.bin di centroid, `v_mm` dari vel.bin; `kel_id` dari batas kelurahan/desa.
- Penduduk per kelurahan (Open Data Jakarta) / desa (BPS) → `pop_share` ∝ luas footprint.
- 3D Tiles via convertwin → `buildings/`; `buildings_index.bin/.json`; `population.json`.
**Terima:** Σ pop_share × pop × aoi_area_frac per kelurahan = pop sumber di dalam AOI (toleransi 0,1%) [T05a bangunan selesai; penduduk menunggu data]; tileset terbuka di Cesium sandcastle.

### [ ] T06 Struktur (Akmal + sonnet-data)
- Akmal digitasi di QGIS: tanggul NCICD eksisting (Marunda/Kalibaru) dan trase GSW 3.3 indikatif, dibagi ruas.
- sonnet-data: validasi skema, isi default (`crest0_m` null bila tak ada sumber), rasterisasi penghalang `barrier_<id>` ke grid (indeks sel per ruas → `structures_cells.json`).
**Terima:** valid terhadap skema; setiap ruas punya sel penghalang kontinu (tanpa celah diagonal untuk 8-tetangga).

### [x] T07 Kerangka web (sonnet-coder)
- Layout: scene Cesium (tengah), panel kontrol (kiri), indikator (kanan), timeline 2026–2100 + play (bawah).
- State store tunggal (zustand atau signal sederhana): tahun, SSP, persentil, skenario penurunan, level pasut, η, struktur aktif + parameternya, konektivitas 4/8, mode bandingkan.
- Loader aset sesuai kontrak; badge status per layer.
**Terima:** scene tampil di AOI; menggeser timeline mengubah state (terlihat di panel debug).

### [x] T08 Mesin genangan (sonnet-coder)
- `core/projections.ts`: WL(t), Z_g(x,t) untuk 3 skenario g(t), C_k(t), freeboard — persis METHODS.md §1–3.
- `core/hydro.ts`: BFS dari `sea.bin`, 4/8-tetangga, penghalang aktif bila C_k(t) ≥ WL(t) dan t ≥ e_k; output Int16 kedalaman (cm) + statistik.
- `worker/flood.worker.ts` dengan transferable buffers.
- Vitest: (a) cekungan tertutup tidak tergenang; (b) celah 1 sel di tanggul → belakang tergenang; (c) 4 vs 8 tetangga berbeda di sambungan diagonal; (d) g(t) tiga skenario cocok dengan nilai tangan.
**Terima:** semua tes hijau; benchmark 1,7 juta sel < 300 ms (cetak hasil).

### Review 1 (23.15–00.00): opus-reviewer untuk T01–T08.

---

## Gelombang 2 — paralel (00.00–03.30)

### [x] T09 Modul Rob (sonnet-coder)
- Hasil worker → canvas RGBA (palet kedalaman) → imagery layer Cesium; update per tahun.
- Indikator: luas tergenang (ha), elevasi darat rata-rata belakang tanggul, grafik luas vs tahun (Chart.js) untuk skenario aktif + pita p17–p83.
**Terima:** peta 2026 (HAT) dibandingkan dengan lokasi rob yang dilaporkan (Marunda Pulo, Kalibaru); screenshot di laporan.

### [x] T10 Modul GSW interaktif (sonnet-coder)
- Editor parameter per ruas: crest0, start/end, settlement, peninggian (ΔH, t_r). Default dari `structures.geojson`.
- Render `WallGraphics` per ruas; ruas belum selesai transparan; tinggi = C_k(t).
- Freeboard minimum per ruas + tahun pertama F < 0; tandai ruas merah saat terlimpasi.
- Mode bandingkan dengan `splitDirection` (kiri tanpa GSW, kanan dengan GSW) — worker dijalankan dua kali.
**Terima:** selama trase belum tertutup, daerah belakang tetap tergenang; setelah tertutup dan F > 0, tidak tergenang.

### [x] T11 Bangunan & keterpaparan (sonnet-coder)
- `Cesium3DTileStyle` dengan ekspresi kedalaman dari WL(t) dan `z0_cm`, `v_mm` (sesuai skenario g(t)); kelas warna METHODS.md §5.
- Hitung bangunan per kelas + penduduk terpapar dari `buildings_index.bin` dan grid kedalaman (di worker).
**Terima:** jumlah bangunan tergenang dari style dan dari worker sama (selisih 0) untuk 3 tahun uji.

### [x] T12 Panel Metode (sonnet-coder)
- Tombol "Metode" di setiap indikator & kontrol → drawer: persamaan (KaTeX), tabel parameter + sumber, asumsi, keterbatasan, referensi (tautan DOI).
- Halaman `/metode` (seluruh METHODS.md) + halaman `/keterbatasan`.
**Terima:** tidak ada indikator tanpa tautan Metode; isi identik dengan `methods.json`.

### [x] T13 Profil melintang + Datum ringkas (sonnet-coder)
- Klik 2 titik → profil: dasar laut (BATNAS jika ada), tanggul, darat Z_g(t), WL(t).
- Toggle "datum asli vs diselaraskan" untuk menunjukkan efek offset datum (pakai offset di header; jika sintetis, beri label).
**Terima:** profil ter-update saat timeline bergerak.

### Review 2 + titik potong (03.30–04.15)
Jika T10 belum PASS: hitung 3 skenario GSW di depan (precompute) dan tampilkan sebagai pilihan tetap.

---

## Gelombang 3 (04.15–06.00)

### [x] T14 Integrasi & deploy (sesi utama + sonnet-coder)
- Badge status semua layer, legenda, halaman tentang + keterbatasan, preset demo (tombol "Skenario demo 1–3").
- Build produksi, deploy, uji di Chrome + layar 1366×768 (Zoom share).
**Terima:** URL publik; `npm run smoke` (Playwright) memotret 2026/2050/2100 dengan dan tanpa GSW tanpa error konsol.

### [x] T15 Audit ilmiah (opus-reviewer)
- Seluruh repo vs METHODS.md; cek tanda, satuan, epoch, double counting VLM; lengkapi DOI dari Crossref.
**Terima:** VERDICT PASS tanpa isu blocking.

---

## v1 (28 Nov – 3 Des)
- [ ] T16 Matriks Kesiapan Data (datasets.json → tabel skor)
- [ ] T17 Clash Ruang (KKPRL/KKPR, mangrove, muara, alur nelayan)
- [ ] T18 Alur CDE ISO 19650 (status, versi, log)
- [ ] T19 Neraca air laguna + kebutuhan pompa
- [ ] T20 Limpasan gelombang (EurOtop 2018)
- [ ] T21 Pita ketidakpastian Monte Carlo (σ_DTM, σ_v, SLR p17–p83)
- [ ] T22 η dari analisis nilai ekstrem (GEV) residu pasut
- [ ] T23 Perluasan AOI ke Babelan bila LiDAR/batimetri BOPPJ tersedia

- Deploy produksi: https://selaras-33.vercel.app (Vercel, statis, 1 Des 2026).
