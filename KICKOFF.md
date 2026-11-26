# Cara mulai di Claude Code

1. Buat folder repo, salin seluruh isi paket ini ke akarnya (termasuk folder `.claude/`).
2. Jalankan sesi utama di Opus:
   ```
   cd selaras-gsw33
   git init
   claude --model opus
   ```
3. Cek agen terbaca: ketik `/agents` → harus muncul `sonnet-coder`, `sonnet-data`, `opus-reviewer`.
4. Tempel prompt pembuka di bawah.

---

## Prompt pembuka (tempel ke sesi Opus)

```
Kamu orchestrator proyek SELARAS 3.3. Baca CLAUDE.md, METHODS.md, TICKETS.md, dan contracts/README.md.

Langkah:
1. Kerjakan T00 sendiri (scaffold, kontrak + validator, AOI, methods_export). Tunjukkan ringkasan dan tunggu
   saya konfirmasi bahwa data mentah (DTM, InSAR, UHSLC, struktur) sudah ada di pipeline/raw/.
2. Jalankan Gelombang 1 secara paralel: T01–T05 dengan subagen sonnet-data, T07–T08 dengan sonnet-coder.
   Tiap subagen hanya boleh menyentuh file yang kamu sebut di brief-nya. T06 tunggu file digitasi dari saya.
3. Setelah tiap tiket selesai, panggil opus-reviewer. FAIL → kembalikan ke coder (maks 2 putaran).
4. Lanjut Gelombang 2 (T09–T13), lalu Gelombang 3 (T14, T15) dengan aturan yang sama.
5. Pukul 03.30 WIB, laporkan status T10 dan rekomendasikan apakah memakai rencana cadangan.

Aturan: jangan mengarang angka ilmiah atau DOI; bila data tidak ada, berhenti dan tanya saya.
Laporkan progres singkat setiap tiket selesai: tiket, verdict reviewer, sisa waktu.
```

---

## Data mentah yang perlu Anda siapkan (pipeline/raw/)
- `dtm/` DTM 1,5 m (cek cakupan ke pesisir Cilincing–Marunda) + titik ikat ke MSL bila ada
- `insar/` dataset Lapadat & Hanssen (4TU.ResearchData)
- `tide/` UHSLC Research Quality stasiun 161, per jam (csv/nc)
- `buildings/` footprint DKI Anda
- `admin/` batas kelurahan/desa + jumlah penduduk
- `structures/` hasil digitasi QGIS: NCICD eksisting + trase GSW 3.3 indikatif, dibagi ruas
- (opsional) BATNAS untuk dasar laut
