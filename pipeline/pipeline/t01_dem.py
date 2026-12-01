"""T01c: DTM 1.5 m (DKI, hydro-enforced + roads) average-resampled to 10 m -> AOI grid (dem.bin), per-cell
source code (dem_source.bin), sea mask (sea.bin) and the computable-area polygon (aoi_boundary.geojson).

DTM only (no DEMNAS fill). The grid starts as the contract grid (contracts/aoi.geojson) and is then cropped:
land cells keep a value only where the DTM has data; the extent shrinks to the bounding box of the DTM-valid land,
extended north to the contract's northern edge so the open sea stays connected to row 0 (flood BFS seeds).
No MSL tie point exists (DTM vertical is orthometric per catalog, geoid unconfirmed),
so: status "Sintetis", offset parameter default 0.0 m, epoch null (not documented).
"""
import argparse
import json
import os
from pathlib import Path

import numpy as np
import rasterio
import shapely
from rasterio import features
from rasterio.enums import Resampling
from rasterio.transform import Affine
from rasterio.warp import reproject
from pyproj import Transformer
from scipy import ndimage
from shapely.geometry import LineString, Polygon, Point, shape, mapping
from shapely.ops import polygonize, unary_union

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "pipeline" / "raw"
OUT = ROOT / "web" / "public" / "data"
NODATA = -32768
DTM_NODATA = -32767
DTM_PATH = Path(os.environ.get("SELARAS_DTM", "/Users/akmal/Documents/thesis/data/forcing-acquisition/data/static/"
                               "dem/jakarta/DTM_DKI_HYDRO_JALAN_1.5m.tif"))
SRC_NONE, SRC_DTM = 0, 1
HOLE_MIN_M2 = 10_000.0  # 1 ha: smaller holes in aoi_boundary are filled
SIMPLIFY_M = 20.0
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


def header(name, g, dtype, units, nodata, source, epoch, datum="MSL_UHSLC161_unverified"):
    return {"name": name, "width": g["width"], "height": g["height"], "origin_x": g["origin_x"],
            "origin_y": g["origin_y"], "cell_m": g["cell_m"], "crs": CRS, "dtype": dtype, "units": units,
            "nodata": nodata, "vertical_datum": datum, "epoch": epoch, "source": source, "status": "Sintetis"}


def crop_window(valid_land: np.ndarray) -> tuple[int, int, int, int]:
    """(r0, r1, c0, c1), end-exclusive: bbox of DTM-valid land; r0 forced to 0 (keep the northern sea edge)."""
    rows, cols = np.flatnonzero(valid_land.any(1)), np.flatnonzero(valid_land.any(0))
    if rows.size == 0:
        raise ValueError("no DTM-valid land cells in the contract grid")
    return 0, int(rows[-1]) + 1, int(cols[0]), int(cols[-1]) + 1


def crop_grid(g: dict, win: tuple[int, int, int, int]) -> dict:
    r0, r1, c0, c1 = win
    cell = g["cell_m"]
    ox, oy = g["origin_x"] + c0 * cell, g["origin_y"] - r0 * cell
    assert ox % cell == 0 and oy % cell == 0, "origin not on a 10 m multiple"
    return {"origin_x": ox, "origin_y": oy, "cell_m": cell, "width": c1 - c0, "height": r1 - r0}


def aoi_mask(dem_cm: np.ndarray, sea: np.ndarray) -> np.ndarray:
    """Computable cells = DTM-valid land U sea."""
    return (dem_cm != NODATA) | (sea == 1)


def aoi_polygon_utm(mask: np.ndarray, g: dict, simplify_m: float = SIMPLIFY_M, hole_min_m2: float = HOLE_MIN_M2):
    """Union of mask cells as (Multi)Polygon in EPSG:32748; holes < hole_min_m2 dropped, then simplified."""
    tf = Affine(g["cell_m"], 0, g["origin_x"], 0, -g["cell_m"], g["origin_y"])
    m = mask.astype(np.uint8)
    polys = [shape(s) for s, v in features.shapes(m, mask=m.astype(bool), transform=tf, connectivity=4) if v == 1]
    out = []
    u = unary_union(polys)
    for p in (u.geoms if u.geom_type == "MultiPolygon" else [u]):
        holes = [h for h in p.interiors if Polygon(h).area >= hole_min_m2]
        q = Polygon(p.exterior, holes).simplify(simplify_m, preserve_topology=True)
        for qq in (q.geoms if q.geom_type == "MultiPolygon" else [q]):
            if not qq.is_empty:
                out.append(Polygon(qq.exterior, [h for h in qq.interiors if Polygon(h).area >= hole_min_m2]))
    return unary_union(out)


def write_aoi_boundary(poly_utm, out: Path) -> dict:
    to_ll = Transformer.from_crs(CRS, "EPSG:4326", always_xy=True)
    ll = shapely.transform(poly_utm, lambda a: np.c_[to_ll.transform(a[:, 0], a[:, 1])])
    gj = {"type": "FeatureCollection", "features": [{
        "type": "Feature",
        "properties": {"name": "Batas AOI prototipe", "status": "Indikatif",
                       "rule": (f"Gabungan sel darat bernilai DTM 1,5 m (dirata-rata ke 10 m) dan sel laut terbuka (sea.bin) pada grid terpangkas; "
                                f"disederhanakan {SIMPLIFY_M:g} m, lubang < 1 ha dihapus.")},
        "geometry": json.loads(json.dumps(mapping(ll)))}]}
    # round to 6 decimals (~0.1 m)
    def rnd(c):
        return [round(c[0], 6), round(c[1], 6)] if isinstance(c[0], (int, float)) else [rnd(x) for x in c]
    gj["features"][0]["geometry"]["coordinates"] = rnd(gj["features"][0]["geometry"]["coordinates"])
    (out / "aoi_boundary.geojson").write_text(json.dumps(gj, ensure_ascii=False))
    return gj


def main(offset_m: float = 0.0, out: Path = OUT) -> dict:
    g0 = load_grid()  # contract grid (never read back from dem.json: keeps the run idempotent)
    out.mkdir(parents=True, exist_ok=True)
    if not DTM_PATH.exists():
        raise FileNotFoundError(f"DTM not found: {DTM_PATH} (set SELARAS_DTM)")
    dtm0 = to_cm(resample_dem(DTM_PATH, g0, src_nodata=DTM_NODATA), offset_m)
    coast0 = coast_water_mask(g0, RAW / "osm" / "coastline.json")
    sea0 = build_sea(coast0, dtm0)
    win = crop_window((sea0 == 0) & (dtm0 != NODATA))
    g = crop_grid(g0, win)
    r0, r1, c0, c1 = win
    dem_cm = dtm0[r0:r1, c0:c1].copy()
    # sea connectivity is re-derived on the cropped grid (components must touch row 0 = the contract's north edge)
    sea = build_sea(coast0[r0:r1, c0:c1], dem_cm)
    land = sea == 0
    land_n = int(land.sum())
    cell_km2 = (g["cell_m"] / 1000.0) ** 2
    src = np.where(dem_cm != NODATA, SRC_DTM, SRC_NONE).astype(np.uint8)

    valid_land = land & (dem_cm != NODATA)
    pct = lambda k: round(100.0 * k / land_n, 2)
    dsea = dem_cm[(sea == 1) & (dem_cm != NODATA)] / 100.0
    dtm_sea = {"cells": int(dsea.size), "of_sea_cells": int(sea.sum())}
    if dsea.size:
        dtm_sea.update({"min_m": round(float(dsea.min()), 3), "median_m": round(float(np.median(dsea)), 3),
                        "max_m": round(float(dsea.max()), 3)})
    coverage = {"land_cells": land_n, "dtm_pct": pct(int(valid_land.sum())), "none_pct": pct(int((land & (dem_cm == NODATA)).sum())),
                "note": "percentages of land cells (sea.bin==0) inside the cropped grid; land cells without DTM are nodata (outside the AOI)"}
    crop_info = {"contract_grid": {k: g0[k] for k in ("origin_x", "origin_y", "width", "height")},
                 "window_rows_cols": [r0, r1, c0, c1],
                 "rule": "bbox of DTM-valid land cells, northern edge kept at the contract grid's row 0 (open-sea connectivity); origin on a 10 m multiple"}
    dem_src = (f"DTM 1.5 m DKI (DTM_DKI_HYDRO_JALAN_1.5m, hydro-enforced + roads, bare-earth, vertical "
               f"orthometric per catalog, geoid not confirmed, no MSL tie, epoch unknown) average-resampled to 10 m; "
               f"DTM only, no DEMNAS or other fill. Land cells without DTM (e.g. Bekasi/Tarumajaya side) are nodata = outside the AOI; "
               f"valid on {coverage['dtm_pct']}% of land cells of the cropped grid. Grid cropped to the DTM-valid land (north edge kept). "
               f"Vertical offset to MSL Jakarta = {offset_m} m (parameter) - no tie point to MSL UHSLC 161; epoch unknown (not documented). "
               f"not fit for rob decisions (METHODS 7.5)")
    sea_src = ("OSM natural=coastline, water side (right of way direction), only components 4-connected to AOI north edge. "
               "Inland DEM<0 cells deliberately excluded: sea cells are flood seeds and never count as wet, and "
               "DEM has no MSL tie point so DEM<0 is unreliable")
    src_src = ("Per-cell provenance of dem.bin: 1 = DTM 1.5 m DKI averaged to 10 m (the only source), 0 = none (no DTM data; "
               "outside the AOI if land)")
    (out / "dem.bin").write_bytes(dem_cm.astype("<i2").tobytes())
    dem_hdr = header("dem", g, "int16", "cm", NODATA, dem_src, None)
    dem_hdr["coverage"] = coverage
    dem_hdr["dtm_over_sea"] = dtm_sea
    dem_hdr["crop"] = crop_info
    dem_hdr["vertical_offset_m"] = offset_m  # parameter applied to every elevation; read by T05 so z0_cm stays consistent
    (out / "dem_source.bin").write_bytes(src.tobytes())
    (out / "dem_source.json").write_text(json.dumps(
        header("dem_source", g, "uint8", "code", None, src_src, None), indent=1, ensure_ascii=False))
    (out / "dem.json").write_text(json.dumps(dem_hdr, indent=1, ensure_ascii=False))
    (out / "sea.bin").write_bytes(sea.astype(np.uint8).tobytes())
    (out / "sea.json").write_text(json.dumps(
        header("sea", g, "uint8", "bool", None, sea_src, None), indent=1, ensure_ascii=False))

    poly = aoi_polygon_utm(aoi_mask(dem_cm, sea), g)
    write_aoi_boundary(poly, out)

    v = dem_cm[dem_cm != NODATA] / 100.0
    stats = {"grid": g, "min_m": float(v.min()), "median_m": float(np.median(v)), "max_m": float(v.max()),
             "valid_land_pct": coverage["dtm_pct"], "sea_pct": float(100 * sea.mean()),
             "aoi_area_km2": round(poly.area / 1e6, 3), "aoi_polygons": len(getattr(poly, "geoms", [poly])),
             "coverage": coverage, "dtm_over_sea": dtm_sea, "window": win}
    print(stats)
    return stats


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--offset-m", type=float, default=0.0)
    main(ap.parse_args().offset_m)
