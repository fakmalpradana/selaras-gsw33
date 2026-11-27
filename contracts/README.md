# Kontrak data SELARAS 3.3 (beku setelah T00)

Semua file di `web/public/data/`. Tinggi: meter atau cm terhadap **MSL stasiun Jakarta (UHSLC 161)**.
CRS grid: EPSG:32748. Byte order: little-endian.

## 1. Grid biner (`*.bin` + `*.json` header)

Header (`dem.json`, `vel.json`, `vel_sigma.json`, `sea.json`):
```json
{
  "name": "dem",
  "width": 1550, "height": 1100,
  "origin_x": 0.0, "origin_y": 0.0,
  "cell_m": 10,
  "crs": "EPSG:32748",
  "dtype": "int16",
  "units": "cm",
  "nodata": -32768,
  "vertical_datum": "MSL_UHSLC161_<periode>",
  "epoch": 2019.5,
  "source": "...",
  "status": "Nyata"
}
```
- `origin_x/origin_y` = pojok kiri-atas; baris dari utara ke selatan.
- `dem.bin`: Z_g pada epoch `epoch` (t_d), cm.
- `vel.bin`: kecepatan vertikal, **mm/tahun**, negatif = turun (`units: "mm/yr"`).
- `vel_sigma.bin`: simpangan baku kecepatan dalam **0,01 mm/tahun** (`units: "0.01 mm/yr"`), karena σ formal InSAR < 1 mm/thn akan hilang bila dibulatkan ke mm. (Perubahan sesi utama, 26 Nov.)
- `sea.bin`: `dtype: "uint8"`, 1 = sel laut terbuka (benih flood fill), 0 = lainnya.

## 2. `tide.json`
```json
{
  "station": "UHSLC 161 Jakarta",
  "record": ["YYYY-MM-DD", "YYYY-MM-DD"],
  "msl_period": ["YYYY", "YYYY"],
  "msl_offset_to_ar6_baseline_m": 0.0,
  "formzahl": 0.0,
  "tide_type": "diurnal | mixed_mainly_diurnal | mixed_mainly_semidiurnal | semidiurnal",
  "levels_m": {"LAT": 0.0, "MLLW": 0.0, "MHHW": 0.0, "MHWS": 0.0, "HAT": 0.0},
  "constituents": {"K1": {"amp_m": 0.0, "phase_deg": 0.0}},
  "method": "utide.solve, ...",
  "status": "Nyata"
}
```
`levels_m` relatif terhadap MSL. Nilai 0.0 di atas hanya placeholder bentuk, bukan data.

## 3. `slr.json`
```json
{
  "source": "IPCC AR6 regional, doi:10.5281/zenodo.5914710",
  "location": {"lat": 0.0, "lon": 0.0, "kind": "grid | tide_gauge", "id": "..."},
  "baseline": "1995-2014",
  "excludes_background_vlm": true,
  "years": [2020, 2030, 2040, 2050, 2060, 2070, 2080, 2090, 2100],
  "units": "m",
  "ssp": {
    "ssp126": {"p17": [], "p50": [], "p83": []},
    "ssp245": {"p17": [], "p50": [], "p83": []},
    "ssp585": {"p17": [], "p50": [], "p83": []}
  },
  "status": "Nyata"
}
```

## 4. `structures.geojson` (EPSG:4326)
LineString per ruas. Properties:
| field | type | arti |
| --- | --- | --- |
| id | string | `ncicd-01`, `gsw33-03` |
| kind | `"ncicd"` \| `"gsw33"` | eksisting / rencana |
| segment | int | urutan ruas |
| status | `"Indikatif"` | wajib |
| crest0_m | number \| null | default tinggi puncak saat selesai (m thd MSL); null = wajib diisi pengguna |
| start_year, end_year | int | jadwal; NCICD eksisting: end_year = tahun selesai |
| settlement | `"local"` \| number | `"local"` = pakai v InSAR di lokasi; angka = mm/thn |
| width_m | number | lebar untuk rasterisasi penghalang |

## 5. Bangunan
- `buildings/tileset.json` (3D Tiles via convertwin). Properti per fitur: `bid`, `z0_cm`, `v_mm`, `area_m2`, `kel_id`.
- `buildings_index.bin` + `.json` header: per bangunan `cell` (uint32, indeks grid), `pop_share` (float32), `kel` (uint16).

## 6. `population.json`
`[{"kel_id": 1, "name": "Marunda", "pop": 0, "year": 0, "source": "..."}]`

## 7. `datasets.json` (registry layer untuk badge & matriks)
`[{"id": "dem", "title": "...", "owner": "...", "status": "Nyata|Indikatif|Sintetis", "crs": "...", "vertical_datum": "...", "epoch": "...", "resolution": "...", "source_url": "...", "licence": "..."}]`

## 8. `methods.json`
Dibangkitkan dari `METHODS.md` oleh `pipeline/pipeline/methods_export.py`.
`{"sections": [{"id": "wl", "title": "...", "latex": ["..."], "params": [{"symbol": "...", "desc": "...", "default": "...", "unit": "...", "source_ref": "..."}], "assumptions": [], "limitations": [], "refs": ["takagi2017"]}], "refs": {"takagi2017": {"citation": "...", "url": "...", "doi": null}}}`

- `dem_source` (uint8, units `code`): 0 = tanpa data, 1 = DTM 1,5 m, 2 = DEMNAS. Perubahan sesi utama (T01b).
- `structures.geojson` `status`: enum Indikatif|Sintetis (Sintetis = ruas digambar di aplikasi). Perubahan sesi utama (T10).
