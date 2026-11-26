"""T01: DEMNAS fallback -> AOI grid (dem.bin) and sea mask (sea.bin).

No 1.5 m DTM and no MSL tie point exist, so: status "Sintetis", offset parameter default 0.0 m,
epoch null (no documented acquisition epoch in the file metadata).
"""
import argparse
import json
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
CRS = "EPSG:32748"


def load_grid() -> dict:
    aoi = json.loads((ROOT / "contracts" / "aoi.geojson").read_text())
    return aoi["features"][0]["properties"]["grid_epsg32748"]


def resample_dem(src_path: Path, g: dict) -> np.ndarray:
    """Average-resample source onto the AOI grid. Returns float32 metres, NaN where no source."""
    dst = np.full((g["height"], g["width"]), np.nan, dtype=np.float32)
    tf = Affine(g["cell_m"], 0, g["origin_x"], 0, -g["cell_m"], g["origin_y"])
    with rasterio.open(src_path) as src:
        reproject(source=rasterio.band(src, 1), destination=dst, dst_transform=tf, dst_crs=CRS,
                  resampling=Resampling.average, src_nodata=src.nodata, dst_nodata=np.nan)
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


def main(offset_m: float = 0.0, out: Path = OUT) -> dict:
    g = load_grid()
    out.mkdir(parents=True, exist_ok=True)
    dem_cm = to_cm(resample_dem(RAW / "demnas" / "demnas_aoi_utm48s.tif", g), offset_m)
    coast = coast_water_mask(g, RAW / "osm" / "coastline.json")
    sea = build_sea(coast, dem_cm)

    med, sigma, lo, hi = reclaimed_band(dem_cm, sea)
    recl = (sea == 0) & (dem_cm != NODATA) & (dem_cm <= round(hi * 100))
    dem_cm[recl] = NODATA
    cell_km2 = (g["cell_m"] / 1000.0) ** 2
    lab, n = ndimage.label(recl, structure=ndimage.generate_binary_structure(2, 1))
    sizes = np.sort(np.bincount(lab.ravel())[1:])[::-1][:5]
    land_n = int((sea == 0).sum())
    nd_pct = 100.0 * int(recl.sum()) / land_n
    recl_info = {"cells": int(recl.sum()), "km2": round(float(recl.sum() * cell_km2), 3),
                 "band_m": [round(lo, 3), round(hi, 3)],
                 "method": (f"band from DEMNAS values over sea.bin==1 cells: median={med:.3f} m, "
                            f"sigma=1.4826*MAD={sigma:.4f} m, band=median+/-{K_MAD:g} sigma; land cells (sea==0) "
                            f"with z <= upper bound set to nodata (reclaimed land still at DEMNAS sea level); "
                            f"= {nd_pct:.2f}% of land cells; documented per METHODS 7.5; counted separately from the <5% nodata criterion")}
    dem_src = (f"DEMNAS fallback (~8 m), not fit for rob decisions (METHODS 7.5); DEMNAS, vertical datum of DEMNAS "
               f"not verified; average-resampled to 10 m; vertical offset to MSL Jakarta "
               f"= {offset_m} m (parameter) - no tie point to MSL UHSLC 161; epoch unknown (not documented); "
               f"reclaimed land at DEMNAS sea level set to nodata: {nd_pct:.2f}% of land cells "
               f"(documented per METHODS 7.5)")
    sea_src = ("OSM natural=coastline, water side (right of way direction), only components 4-connected to AOI north edge. "
               "Inland DEM<0 cells deliberately excluded: sea cells are flood seeds and never count as wet, and "
               "DEMNAS fallback has no MSL tie point so DEM<0 is unreliable")
    (out / "dem.bin").write_bytes(dem_cm.astype("<i2").tobytes())
    dem_hdr = header("dem", g, "int16", "cm", NODATA, dem_src, None)
    dem_hdr["reclaimed_nodata"] = recl_info
    (out / "dem.json").write_text(json.dumps(dem_hdr, indent=1, ensure_ascii=False))
    (out / "sea.bin").write_bytes(sea.astype(np.uint8).tobytes())
    (out / "sea.json").write_text(json.dumps(
        header("sea", g, "uint8", "bool", None, sea_src, None), indent=1, ensure_ascii=False))

    land = sea == 0
    valid = dem_cm != NODATA
    v = dem_cm[valid] / 100.0
    stats = {"min_m": float(v.min()), "median_m": float(np.median(v)), "max_m": float(v.max()),
             "nodata_land_pct": float(100 * (~valid & land).sum() / land.sum()),  # includes reclaimed
             "sea_pct": float(100 * sea.mean()), "reclaimed": recl_info, "patches": int(n),
             "largest_patches_km2": [round(float(x * cell_km2), 3) for x in sizes]}
    print(stats)
    return stats


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--offset-m", type=float, default=0.0)
    main(ap.parse_args().offset_m)
