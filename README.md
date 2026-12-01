# SELARAS 3.3 — Digital Twin Rob & Giant Sea Wall

Prototipe web interaktif untuk rapat koordinasi BOPPJ (Pertemuan I: 27 Nov 2026, Pertemuan II: 4 Des 2026), Sub-segmen 3.3 Giant Sea Wall, koridor Cilincing–Marunda (Jakarta Utara).

**Demo:** https://selaras-33.vercel.app

Pertanyaan inti: *dengan tinggi dan jadwal pembangunan tertentu, sampai tahun berapa GSW 3.3 melindungi Cilincing–Marunda, dan siapa yang tetap tergenang?*

> **Status data: prototipe, bukan untuk keputusan.** DEM berasal dari DTM DKI 1,5 m yang belum terikat ke MSL Jakarta. Setiap layer di UI berlabel `Nyata` / `Indikatif` / `Sintetis`. Lihat panel *Keterbatasan* dan [METHODS.md](METHODS.md).

## Tampilan

**Peta 3D** — genangan rob dan bangunan LOD1 per tahun (2026–2100)

![Peta 3D](docs/preview/peta-3d.webp)

**Ringkasan** — skenario aktif, luas genangan, bangunan terdampak per tahun acuan

![Ringkasan](docs/preview/ringkasan.webp)

**Data** — tabel per kelurahan, ruas struktur, bangunan, dan dataset

![Data](docs/preview/data.webp)

## Metode

[METHODS.md](METHODS.md) adalah sumber kebenaran ilmiah tunggal: persamaan, konstanta, dan referensi. Kode, `methods.json`, dan panel Metode harus konsisten dengannya. Tidak ada angka tanpa sumber; nilai tanpa sumber menjadi parameter pengguna dengan default yang dijelaskan.

- Semua tinggi dalam meter terhadap MSL stasiun pasut Jakarta (UHSLC 161); grid disimpan Int16 dalam cm.
- CRS kerja EPSG:32748 (UTM 48S); web memakai WGS84 / Cesium.

## Struktur

```
contracts/    skema JSON + spesifikasi biner
pipeline/     pipeline data Python (uv, rasterio, geopandas, utide)
web/          Vite + TypeScript + CesiumJS
METHODS.md    metode dan referensi
TICKETS.md    daftar tiket dan status
```

## Menjalankan

Web (aset hasil pipeline sudah ada di `web/public/data/`):

```bash
cd web
npm ci
npm run dev      # pengembangan
npm test         # Vitest
npm run build    # tsc + vite build -> web/dist
```

Pipeline (membutuhkan data mentah di `pipeline/raw/`, tidak disertakan di repo):

```bash
cd pipeline
uv run python -m pipeline.run_all
uv run pytest
```

## CI/CD

- **CI:** GitHub Actions ([ci.yml](.github/workflows/ci.yml)) menjalankan `npm test` dan `npm run build` pada setiap push ke `main` dan pull request.
- **CD:** Vercel (integrasi Git) men-deploy setiap push ke `main` ke https://selaras-33.vercel.app; riwayatnya tampil di tab *Deployments* repo ini.

## Sumber data

Tapak bangunan © Dinas CKTRP DKI Jakarta; DTM DKI 1,5 m; kecepatan vertikal InSAR (Lapadat & Hanssen, 4TU.ResearchData); pasang surut UHSLC/JASL; garis pantai OpenStreetMap contributors. Rincian per dataset ada di tab *Data → Dataset*. Lisensi sejumlah data belum dikonfirmasi; periksa sebelum memakai ulang.
