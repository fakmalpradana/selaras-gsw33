"""T03: IPCC AR6 regional sea-level projections (no background VLM) -> web/public/data/slr.json.

Source: Zenodo 10.5281/zenodo.5914710 (ar6-regional_novlm-confidence.zip), medium confidence.
Nearest AR6 location to the AOI centroid; tide-gauge ids (< 1e9) preferred when one lies within
MAX_GAUGE_KM of the AOI centroid, else nearest grid point (ids >= 1e9).
"""
import json
from pathlib import Path

import numpy as np
import xarray as xr

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "pipeline" / "raw" / "slr"
OUT = ROOT / "web" / "public" / "data" / "slr.json"
AOI = ROOT / "contracts" / "aoi.geojson"

SSPS = ["ssp126", "ssp245", "ssp585"]
YEARS = [2020, 2030, 2040, 2050, 2060, 2070, 2080, 2090, 2100]
QUANTILES = {"p17": 0.17, "p50": 0.5, "p83": 0.83}
MAX_GAUGE_KM = 50.0  # a gauge farther than this is not representative of the AOI; fall back to grid
GAUGE_ID_LIMIT = 10**9


def aoi_centroid() -> tuple[float, float]:
    ring = json.loads(AOI.read_text())["features"][0]["geometry"]["coordinates"][0]
    lons = [p[0] for p in ring]
    lats = [p[1] for p in ring]
    return (min(lats) + max(lats)) / 2, (min(lons) + max(lons)) / 2


def dist_km(lat, lon, lat0, lon0):
    return np.hypot(np.asarray(lat) - lat0, (np.asarray(lon) - lon0) * np.cos(np.radians(lat0))) * 111.19


def pick_location(ds: xr.Dataset, lat0: float, lon0: float) -> int:
    """Index into `locations` of the chosen point."""
    lat, lon, ids = ds.lat.values, ds.lon.values, ds.locations.values
    d = dist_km(lat, lon, lat0, lon0)
    gauge = ids < GAUGE_ID_LIMIT
    if gauge.any():
        ig = int(np.argmin(np.where(gauge, d, np.inf)))
        if d[ig] <= MAX_GAUGE_KM:
            return ig
    return int(np.argmin(np.where(~gauge, d, np.inf)))


def build() -> dict:
    lat0, lon0 = aoi_centroid()
    out_ssp, loc = {}, None
    for ssp in SSPS:
        ds = xr.open_dataset(RAW / f"total_{ssp}_medium_confidence_values_novlm.nc")
        units = ds.sea_level_change.attrs.get("units")
        if units != "mm":
            raise ValueError(f"unexpected units {units!r} in {ssp}")
        i = pick_location(ds, lat0, lon0)
        lid = int(ds.locations.values[i])
        cur = {"lat": float(ds.lat.values[i]), "lon": float(ds.lon.values[i]),
               "kind": "tide_gauge" if lid < GAUGE_ID_LIMIT else "grid", "id": str(lid)}
        if loc is not None and cur != loc:
            raise ValueError("location differs between SSP files")
        loc = cur
        out_ssp[ssp] = {}
        for key, q in QUANTILES.items():
            qi = int(np.argmin(np.abs(ds.quantiles.values - q)))
            if abs(ds.quantiles.values[qi] - q) > 1e-9:
                raise ValueError(f"quantile {q} not found")
            vals = ds.sea_level_change.isel(quantiles=qi, locations=i).sel(years=YEARS).values
            out_ssp[ssp][key] = [round(float(v) / 1000.0, 3) for v in vals]
        ds.close()
    return {
        "source": "IPCC AR6 regional, doi:10.5281/zenodo.5914710",
        "location": loc,
        "baseline": "1995-2014",
        "excludes_background_vlm": True,
        "years": YEARS,
        "units": "m",
        "ssp": out_ssp,
        "status": "Nyata",
    }


def main() -> None:
    data = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=1))
    print(f"wrote {OUT}; location {data['location']}")
    for s, v in data["ssp"].items():
        print(s, "p50 2100 =", v["p50"][-1], "m")


if __name__ == "__main__":
    main()
