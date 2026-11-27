"""T01b: DTM 1.5 m (DKI, hydro-enforced + roads) average-resampled to 10 m, DEMNAS fill elsewhere
-> AOI grid (dem.bin), per-cell source code (dem_source.bin) and sea mask (sea.bin).

No MSL tie point exists (DTM vertical is orthometric per catalog, geoid unconfirmed; DEMNAS datum unverified),
so: status "Sintetis", offset parameter default 0.0 m, epoch null (not documented).
"""
import argparse
import json
import os
from pathlib import Path

import numpy as np
import rasterio
from rasterio import features
from rasterio.enums import Resampling
from rasterio.transform import Affine
from rasterio.warp import reproject
from pyproj import Transformer
from scipy import ndimage
from shapely.geometry import LineString, Polygon, Point
from shapely.ops import polygonize, unary_union

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "pipeline" / "raw"
OUT = ROOT / "web" / "public" / "data"
NODATA = -32768
DTM_NODATA = -32767
DTM_PATH = Path(os.environ.get("SELARAS_DTM", "/Users/akmal/Documents/thesis/data/forcing-acquisition/data/static/"
                               "dem/jakarta/DTM_DKI_HYDRO_JALAN_1.5m.tif"))
DEMNAS_PATH = RAW / "demnas" / "demnas_aoi_utm48s.tif"
SRC_NONE, SRC_DTM, SRC_DEMNAS = 0, 1, 2
CRS = "EPSG:32748"


def load_grid() -> dict:
    aoi = json.loads((ROOT / "contracts" / "aoi.geojson").read_text())
    return aoi["features"][0]["properties"]["grid_epsg32748"]


def resample_dem(src_path: Path, g: dict, src_nodata=None) -> np.ndarray:
    """Average-resample source onto the AOI grid. Returns float32 metres, NaN where no source."""
    dst = np.full((g["height"], g["width"]), np.nan, dtype=np.float32)
    tf = Affine(g["cell_m"], 0, g["origin_x"], 0, -g["cell_m"], g["origin_y"])
    with rasterio.open(src_path) as src:
        reproject(source=rasterio.band(src, 1), destination=dst, dst_transform=tf, dst_crs=CRS,
                  resampling=Resampling.average, src_nodata=src.nodata if src_nodata is None else src_nodata,
                  dst_nodata=np.nan)
    return dst


def to_cm(z_m: np.ndarray, offset_m: float) -> np.ndarray:
    out = np.full(z_m.shape, NODATA, dtype=np.int16)
    ok = np.isfinite(z_m)
    out[ok] = np.clip(np.rint((z_m[ok] + offset_m) * 100.0), -32767, 32767).astype(np.int16)
    return out


def coast_water_mask(g: dict, coast_json: Path) -> np.ndarray:
    """Water side of OSM coastline (water on the RIGHT of way direction) inside the AOI."""
    to_utm = Transformer.from_crs("EPSG:4326", CRS, always_xy=True).transform
    lines = []
    for e in json.loads(coast_json.read_text())["elements"]:
        if e["type"] == "way" and e.get("geometry"):
            pts = [to_utm(p["lon"], p["lat"]) for p in e["geometry"]]
            lines.append(LineString(pts))
    x0, y0 = g["origin_x"], g["origin_y"]
    x1, y1 = x0 + g["width"] * g["cell_m"], y0 - g["height"] * g["cell_m"]
    box = Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
    segs = [(a, b) for ln in lines for a, b in zip(ln.coords[:-1], ln.coords[1:])]
    pieces = list(polygonize(unary_union([box.boundary] + [ln.intersection(box) for ln in lines])))
    water = []
    for poly in pieces:
        if not poly.intersects(box) or poly.area == 0:
            continue
        p = poly.representative_point()
        best = min(segs, key=lambda s: LineString(s).distance(p))
        (ax, ay), (bx, by) = best
        cross = (bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax)
        if cross < 0:  # point on right-hand side of directed segment
            water.append(poly)
    mask = np.zeros((g["height"], g["width"]), dtype=np.uint8)
    if water:
        tf = Affine(g["cell_m"], 0, x0, 0, -g["cell_m"], y0)
        mask = features.rasterize([(w, 1) for w in water], out_shape=mask.shape, transform=tf,
                                  fill=0, dtype="uint8", all_touched=False)
    return mask


def build_sea(coast: np.ndarray, dem_cm: np.ndarray) -> np.ndarray:
    """Open sea = OSM coastline water side only; keep only 4-connected components touching row 0.

    Inland DEM<0 cells are deliberately NOT added: sea cells are flood seeds (never counted as wet), and
    DEMNAS has no MSL tie, so DEM<0 is unreliable and would hide real inland flooding.
    """
    cand = coast == 1
    lab, _ = ndimage.label(cand, structure=ndimage.generate_binary_structure(2, 1))
    north = np.unique(lab[0][lab[0] > 0])
    return np.isin(lab, north).astype(np.uint8)


K_MAD = 3.0  # 3 robust sigmas (1.4826*MAD): ~99.7% of a Gaussian sea-surface noise; see report


def reclaimed_band(dem_cm: np.ndarray, sea: np.ndarray, k: float = K_MAD):
    """DEMNAS sea-surface band from data: median of z over sea cells, hi = median + k * 1.4826 * MAD."""
    z = dem_cm[(sea == 1) & (dem_cm != NODATA)] / 100.0
    med = float(np.median(z))
    sigma = 1.4826 * float(np.median(np.abs(z - med)))
    return med, sigma, med - k * sigma, med + k * sigma


def header(name, g, dtype, units, nodata, source, epoch, datum="MSL_UHSLC161_unverified"):
    return {"name": name, "width": g["width"], "height": g["height"], "origin_x": g["origin_x"],
            "origin_y": g["origin_y"], "cell_m": g["cell_m"], "crs": CRS, "dtype": dtype, "units": units,
            "nodata": nodata, "vertical_datum": datum, "epoch": epoch, "source": source, "status": "Sintetis"}


def merge_sources(dtm_cm: np.ndarray, demnas_cm: np.ndarray):
    """DTM where it has data, DEMNAS elsewhere. Returns (dem_cm, source codes)."""
    use_dtm = dtm_cm != NODATA
    use_dem = ~use_dtm & (demnas_cm != NODATA)
    dem = np.where(use_dtm, dtm_cm, np.where(use_dem, demnas_cm, NODATA)).astype(np.int16)
    src = np.where(use_dtm, SRC_DTM, np.where(use_dem, SRC_DEMNAS, SRC_NONE)).astype(np.uint8)
    return dem, src


def main(offset_m: float = 0.0, out: Path = OUT) -> dict:
    g = load_grid()
    out.mkdir(parents=True, exist_ok=True)
    if not DTM_PATH.exists():
        raise FileNotFoundError(f"DTM not found: {DTM_PATH} (set SELARAS_DTM)")
    demnas_cm = to_cm(resample_dem(DEMNAS_PATH, g), offset_m)
    dtm_cm = to_cm(resample_dem(DTM_PATH, g, src_nodata=DTM_NODATA), offset_m)
    coast = coast_water_mask(g, RAW / "osm" / "coastline.json")
    dem_cm, src = merge_sources(dtm_cm, demnas_cm)
    sea = build_sea(coast, dem_cm)
    land = sea == 0
    land_n = int(land.sum())
    cell_km2 = (g["cell_m"] / 1000.0) ** 2

    # coverage before reclaimed-nodata (land cells)
    dtm_land = int((land & (src == SRC_DTM)).sum())
    demnas_land = int((land & (src == SRC_DEMNAS)).sum())
    none_land = int((land & (src == SRC_NONE)).sum())
    # DTM - DEMNAS over overlapping land cells (reported only, never applied)
    ov = land & (dtm_cm != NODATA) & (demnas_cm != NODATA)
    d = (dtm_cm[ov].astype(np.int32) - demnas_cm[ov].astype(np.int32)) / 100.0
    diff = {"cells": int(ov.sum()),
            "median_m": round(float(np.median(d)), 3) if d.size else None,
            "p05_m": round(float(np.percentile(d, 5)), 3) if d.size else None,
            "p95_m": round(float(np.percentile(d, 95)), 3) if d.size else None,
            "applied_as_correction": False}
    # DTM over sea.bin cells
    dsea = dtm_cm[(sea == 1) & (dtm_cm != NODATA)] / 100.0
    dtm_sea = {"cells": int(dsea.size), "of_sea_cells": int(sea.sum())}
    if dsea.size:
        dtm_sea.update({"min_m": round(float(dsea.min()), 3), "median_m": round(float(np.median(dsea)), 3),
                        "max_m": round(float(dsea.max()), 3)})

    # reclaimed-land rule (METHODS 7.5): DEMNAS-sourced cells only; band from DEMNAS values over sea cells
    med, sigma, lo, hi = reclaimed_band(demnas_cm, sea)
    recl = land & (src == SRC_DEMNAS) & (dem_cm <= round(hi * 100))
    dem_cm[recl] = NODATA
    src[recl] = SRC_NONE
    lab, n = ndimage.label(recl, structure=ndimage.generate_binary_structure(2, 1))
    sizes = np.sort(np.bincount(lab.ravel())[1:])[::-1][:5]
    nd_pct = 100.0 * int(recl.sum()) / land_n
    pct = lambda k: round(100.0 * k / land_n, 2)
    recl_info = {"cells": int(recl.sum()), "km2": round(float(recl.sum() * cell_km2), 3),
                 "band_m": [round(lo, 3), round(hi, 3)],
                 "method": (f"band from DEMNAS-only values over sea.bin==1 cells: median={med:.3f} m, "
                            f"sigma=1.4826*MAD={sigma:.4f} m, band=median+/-{K_MAD:g} sigma; DEMNAS-sourced land cells "
                            f"(sea==0) with z <= upper bound set to nodata (reclaimed land still at DEMNAS sea level); "
                            f"DTM-sourced cells (bare-earth) are never nodata'd by this rule; "
                            f"= {nd_pct:.2f}% of land cells; documented per METHODS 7.5; counted separately from the <5% nodata criterion")}
    coverage = {"land_cells": land_n, "dtm_pct": pct(dtm_land), "demnas_pct": pct(demnas_land),
                "none_pct": pct(none_land), "demnas_reclaimed_nodata_pct": round(nd_pct, 2),
                "note": "percentages of land cells (sea.bin==0) before the reclaimed-land nodata rule; "
                        "DEMNAS-sourced cells later set to nodata are given code 0 in dem_source.bin"}
    dem_src = (f"Composite: DTM 1.5 m DKI (DTM_DKI_HYDRO_JALAN_1.5m, hydro-enforced + roads, bare-earth, vertical "
               f"orthometric per catalog, geoid not confirmed, no MSL tie, epoch unknown) average-resampled to 10 m "
               f"where it has data ({pct(dtm_land)}% of land cells); DEMNAS fallback (~8 m, vertical datum not verified, "
               f"average-resampled to 10 m) elsewhere ({pct(demnas_land)}% of land cells, not fit for rob decisions, "
               f"METHODS 7.5); per-cell source in dem_source.bin. Vertical offset to MSL Jakarta = {offset_m} m "
               f"(parameter, applied to both sources) - no tie point to MSL UHSLC 161; epoch unknown (not documented); "
               f"DEMNAS-sourced reclaimed land at DEMNAS sea level set to nodata: {nd_pct:.2f}% of land cells "
               f"(documented per METHODS 7.5; not applied to DTM cells)")
    sea_src = ("OSM natural=coastline, water side (right of way direction), only components 4-connected to AOI north edge. "
               "Inland DEM<0 cells deliberately excluded: sea cells are flood seeds and never count as wet, and "
               "DEM has no MSL tie point so DEM<0 is unreliable")
    src_src = ("Per-cell provenance of dem.bin: 1 = DTM 1.5 m averaged to 10 m, 2 = DEMNAS fill, 0 = none "
               "(no data, or DEMNAS reclaimed-land nodata per METHODS 7.5)")
    (out / "dem.bin").write_bytes(dem_cm.astype("<i2").tobytes())
    dem_hdr = header("dem", g, "int16", "cm", NODATA, dem_src, None)
    dem_hdr["reclaimed_nodata"] = recl_info
    dem_hdr["coverage"] = coverage
    dem_hdr["dtm_minus_demnas_overlap"] = diff
    dem_hdr["dtm_over_sea"] = dtm_sea
    (out / "dem_source.bin").write_bytes(src.tobytes())
    (out / "dem_source.json").write_text(json.dumps(
        header("dem_source", g, "uint8", "code", None, src_src, None), indent=1, ensure_ascii=False))
    (out / "dem.json").write_text(json.dumps(dem_hdr, indent=1, ensure_ascii=False))
    (out / "sea.bin").write_bytes(sea.astype(np.uint8).tobytes())
    (out / "sea.json").write_text(json.dumps(
        header("sea", g, "uint8", "bool", None, sea_src, None), indent=1, ensure_ascii=False))

    valid = dem_cm != NODATA
    v = dem_cm[valid] / 100.0
    stats = {"min_m": float(v.min()), "median_m": float(np.median(v)), "max_m": float(v.max()),
             "nodata_land_pct": float(100 * (~valid & land).sum() / land.sum()),  # includes reclaimed
             "sea_pct": float(100 * sea.mean()), "reclaimed": recl_info, "coverage": coverage,
             "dtm_minus_demnas_overlap": diff, "dtm_over_sea": dtm_sea, "patches": int(n),
             "largest_patches_km2": [round(float(x * cell_km2), 3) for x in sizes]}
    print(stats)
    return stats


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--offset-m", type=float, default=0.0)
    main(ap.parse_args().offset_m)
