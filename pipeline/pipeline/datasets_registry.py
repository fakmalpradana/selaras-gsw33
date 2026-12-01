"""Build web/public/data/datasets.json (contracts/README.md section 7) from the headers of the built assets.

Rule: every field comes from an asset header or from METHODS.md references. Anything the headers do not state is
null (unknown / not applicable). Nothing is guessed. `files` (extra field) lists the files of each layer so the
web loader only requests optional assets that exist.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "web" / "public" / "data"

LAPADAT_DOI = "https://doi.org/10.4121/39e7a39c-d305-425f-b238-1f3a4271dda9"  # METHODS.md [lapadat2025]
AR6_URL = "https://sealevel.nasa.gov/ipcc-ar6-sea-level-projection-tool"  # METHODS.md [ar6]
UHSLC_URL = "https://uhslc.soest.hawaii.edu/datainfo/"  # METHODS.md [uhslc]
OSM_OWNER = "OpenStreetMap contributors"  # header source of sea.json (coastline)
OSM_LICENCE = "ODbL"
CKTRP_OWNER = "Dinas Cipta Karya, Tata Ruang dan Pertanahan (CKTRP) DKI Jakarta"
CKTRP_LICENCE = "belum dikonfirmasi"


def _read(data: Path, name: str):
    p = data / name
    return json.loads(p.read_text()) if p.exists() else None


def _grid_entry(h: dict, *, id: str, title: str, owner, resolution, source_url, licence, files, crs=None, datum=None) -> dict:
    return {
        "id": id, "title": title, "owner": owner, "status": h["status"],
        "crs": h.get("crs") if crs is None else crs,
        "vertical_datum": h.get("vertical_datum") if datum is None else datum,
        "epoch": h.get("epoch"), "resolution": resolution,
        "source_url": source_url, "licence": licence, "files": files,
    }


def build(data: Path = DATA) -> list[dict]:
    out: list[dict] = []
    dem, dsrc, sea = _read(data, "dem.json"), _read(data, "dem_source.json"), _read(data, "sea.json")
    vel, vsig = _read(data, "vel.json"), _read(data, "vel_sigma.json")
    tide, slr = _read(data, "tide.json"), _read(data, "slr.json")
    bld, meth = _read(data, "buildings_index.json"), _read(data, "methods.json")
    cell = lambda h: f"{h['cell_m']} m"
    if dem:
        cov = dem["coverage"]
        out.append(_grid_entry(
            dem, id="dem", title="DEM (Z_g): DTM DKI 1,5 m (bare-earth, hydro-enforced + jalan)",
            owner=None, source_url=None, licence=None, files=["dem.json", "dem.bin"],
            resolution=f"{cell(dem)} (DTM 1,5 m dirata-rata ke {cell(dem)}; {cov['dtm_pct']}% sel darat bernilai, sisanya di luar AOI)"))
    if dsrc:
        out.append(_grid_entry(
            dsrc, id="dem_source", title="Sumber per sel DEM (0 tanpa data, 1 DTM DKI 1,5 m)",
            owner=None, source_url=None, licence=None, files=["dem_source.json", "dem_source.bin"], resolution=cell(dsrc)))
    if sea:
        out.append(_grid_entry(
            sea, id="sea", title="Laut terbuka (garis pantai OSM)", owner=OSM_OWNER, source_url=None,
            licence=OSM_LICENCE, files=["sea.json", "sea.bin"], resolution=cell(sea)))
    if vel:
        out.append(_grid_entry(
            vel, id="vel", title="Kecepatan vertikal InSAR 2014-2025 (komponen Up)",
            owner="Lapadat & Hanssen (4TU.ResearchData)", source_url=LAPADAT_DOI, licence=None,
            files=["vel.json", "vel.bin"], resolution=f"{cell(vel)} (IDW dari titik RUM spasi 450 m)", datum=None))
    if vsig:
        out.append(_grid_entry(
            vsig, id="vel_sigma", title="Simpangan baku kecepatan vertikal InSAR",
            owner="Lapadat & Hanssen (4TU.ResearchData)", source_url=LAPADAT_DOI, licence=None,
            files=["vel_sigma.json", "vel_sigma.bin"], resolution=f"{cell(vsig)} (IDW dari titik RUM spasi 450 m)"))
    if tide:
        out.append({
            "id": "tide", "title": f"Pasang surut {tide['station']}", "owner": "UHSLC/JASL (Research Quality Data Set)",
            "status": tide["status"], "crs": None,
            "vertical_datum": "MSL rekaman stasiun 161 (nilai levels_m relatif terhadap MSL ini)",
            "epoch": f"MSL {tide['msl_period'][0]}-{tide['msl_period'][1]}; rekaman {tide['record'][0]} s.d. {tide['record'][1]}",
            "resolution": "jam-jaman (konstituen harmonik utide)", "source_url": UHSLC_URL, "licence": None,
            "files": ["tide.json"],
        })
    if slr:
        loc = slr["location"]
        out.append({
            "id": "slr", "title": "Proyeksi kenaikan muka laut IPCC AR6 (regional)", "owner": "IPCC AR6 (NASA Sea Level Projection Tool)",
            "status": slr["status"], "crs": None,
            "vertical_datum": f"anomali terhadap baseline {slr['baseline']}; tanpa VLM latar belakang",
            "epoch": f"baseline {slr['baseline']}", "resolution": f"titik grid AR6 id {loc['id']} (lat {loc['lat']}, lon {loc['lon']}), dekadal 2020-2100",
            "source_url": AR6_URL, "licence": None, "files": ["slr.json"],
        })
    if bld:
        geom = _read(data, "buildings_geom.json")
        files = ["buildings_index.json", "buildings_index.bin", "buildings_attrs.bin", "buildings_kel.json"]
        if geom:
            files += ["buildings_geom.json", "buildings_geom.bin", "buildings_geom_idx.bin", "buildings_meta.bin"]
        entry = {
            "id": "buildings_dcktrp", "title": "Tapak bangunan Dinas CKTRP DKI (keterpaparan, LOD1)", "owner": CKTRP_OWNER,
            "status": bld["status"], "crs": dem["crs"] if dem else None, "vertical_datum": None,
            "epoch": None, "resolution": f"{bld['count']} footprint; indeks ke sel grid AOI",
            "source_url": None, "licence": CKTRP_LICENCE, "files": files,
        }
        if geom:
            entry["status_footprint"], entry["status_height"] = geom["status_footprint"], geom["status_height"]
        out.append(entry)
    pop = _read(data, "population.json")
    if pop is not None:
        out.append({"id": "population", "title": "Penduduk per kelurahan", "owner": None, "status": "Indikatif", "crs": None,
                    "vertical_datum": None, "epoch": None, "resolution": "kelurahan", "source_url": None, "licence": None,
                    "files": ["population.json"]})
    st = _read(data, "structures.geojson")
    if st is not None:
        feats = st.get("features", [])
        status = next((f["properties"]["status"] for f in feats if f.get("properties", {}).get("status")), "Indikatif")
        out.append({"id": "structures", "title": "Tanggul / GSW (trase)", "owner": None, "status": status, "crs": "EPSG:4326",
                    "vertical_datum": None, "epoch": None, "resolution": "garis (trase)", "source_url": None, "licence": None,
                    "files": ["structures.geojson"]})
    if meth:
        # methods.json carries no status field; METHODS.md is a documented model, not a measurement -> Indikatif.
        out.append({"id": "methods", "title": "Metode dan keterbatasan (METHODS.md)", "owner": None, "status": "Indikatif",
                    "crs": None, "vertical_datum": None, "epoch": None, "resolution": None,
                    "source_url": None, "licence": None, "files": ["methods.json"]})
    for e in out:
        e["used"] = True  # registry lists only layers the prototype uses (OSM buildings and DEMNAS are no longer used)
    return out


def main(data: Path = DATA) -> int:
    reg = build(data)
    (data / "datasets.json").write_text(json.dumps(reg, indent=1, ensure_ascii=False) + "\n")
    print(f"datasets.json: {len(reg)} entries ({', '.join(e['id'] for e in reg)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
