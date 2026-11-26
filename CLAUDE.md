# SELARAS 3.3 — Digital Twin Rob & Giant Sea Wall (Sub-segmen 3.3)

Prototype web interaktif untuk rapat koordinasi BOPPJ (Pertemuan I: 27 Nov 2026, Pertemuan II: 4 Des 2026).
Pertanyaan inti: "Dengan tinggi dan jadwal pembangunan tertentu, sampai tahun berapa GSW 3.3 melindungi
Cilincing–Marunda, dan siapa yang tetap tergenang?"

## Peran
- **Sesi utama (Opus)**: planner + orchestrator. Memecah tiket, menetapkan kontrak, menjalankan gelombang,
  integrasi akhir. Tidak menulis fitur besar sendiri bila bisa didelegasikan.
- **sonnet-data** (Sonnet): pipeline Python di `pipeline/`. Output hanya ke `web/public/data/`.
- **sonnet-coder** (Sonnet): frontend di `web/`.
- **opus-reviewer** (Opus): review diff terhadap kriteria tiket DAN `METHODS.md`. Tidak mengedit.

## Alur kerja per tiket
1. Opus menulis brief tiket (dari `TICKETS.md`) + file yang boleh disentuh.
2. Spawn coder yang sesuai. Tiket paralel tidak boleh menyentuh file yang sama.
3. Coder: implementasi → jalankan tes (`pytest` / `npm test`) → ringkasan perubahan + hasil tes.
4. Spawn `opus-reviewer` dengan nomor tiket. Verdict PASS → lanjut. FAIL → kembali ke coder (maks 2 putaran),
   setelah itu Opus memutuskan.
5. Centang tiket di `TICKETS.md`, commit dengan pesan `T0x: ...`.

## Aturan keras
1. `METHODS.md` adalah sumber kebenaran tunggal. Kode, `methods.json`, dan panel Metode harus konsisten.
   Mengubah persamaan = ubah METHODS.md dulu + review Opus.
2. Kontrak data di `contracts/` dibekukan setelah T00. Perubahan hanya oleh sesi utama.
3. **Tidak ada angka karangan.** Setiap konstanta punya sumber di METHODS.md, atau menjadi parameter pengguna
   dengan default yang dijelaskan. Jangan mengarang nilai pasut, laju turun, tinggi tanggul, atau DOI.
4. Setiap layer di UI berlabel status: `Nyata` / `Indikatif` / `Sintetis`.
5. Semua tinggi dalam meter terhadap MSL stasiun pasut Jakarta (UHSLC 161). Grid disimpan Int16 dalam cm.
6. CRS kerja: EPSG:32748 (UTM 48S). Web: WGS84 / Cesium.
7. Teks UI dalam Bahasa Indonesia; kode, komentar, nama variabel dalam bahasa Inggris.
8. Sitasi: hanya yang ada di METHODS.md bagian Referensi. Reviewer mengecek DOI ke Crossref sebelum deploy.

## Wilayah studi (AOI)
Koridor barat Sub-segmen 3.3: Cilincing–Marunda (Jakarta Utara) s.d. Kali Blencong/Tarumajaya,
bbox kira-kira lon 106.89–107.03, lat -6.17 – -6.07 (cek ulang di T00 terhadap garis pantai dan trase).

## Stack
- `pipeline/`: Python 3.11, uv, rasterio, numpy, geopandas, pyproj, utide, xarray.
- `web/`: Vite + TypeScript + CesiumJS (vite-plugin-cesium), Chart.js, KaTeX, Vitest, Playwright (smoke).
- Deploy statis (Vercel/Netlify). Tanpa backend, tanpa login.

## Perintah
- `cd pipeline && uv run python -m pipeline.run_all` — bangun semua aset ke `web/public/data/`
- `cd pipeline && uv run pytest`
- `cd web && npm run dev` · `npm test` · `npm run build` · `npm run smoke`

## Struktur repo
```
contracts/            skema JSON + spesifikasi biner (beku setelah T00)
pipeline/             skrip data (sonnet-data)
web/src/core/         hydro.ts, projections.ts, structures.ts (murni, teruji)
web/src/worker/       flood.worker.ts
web/src/modules/      rob/, gsw/, methods/, profile/, matrix/ (v1)
web/src/ui/           layout, timeline, panels, badges
web/public/data/      aset hasil pipeline (jangan diedit manual)
METHODS.md            sumber kebenaran ilmiah
TICKETS.md            daftar tiket + status
```
