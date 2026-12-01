"""T05b: building index from the Dinas CKTRP DKI footprint extraction (replaces OSM).

Source: <TILE>/<TILE>_BO.shp tiles (EPSG:32748). Tiles are prefiltered by the .shp header bbox against the AOI grid
extent (dem.json). A building is kept when its footprint centroid is in a valid grid cell (dem != nodata and sea == 0).
Invalid geometries -> make_valid; zero-area slivers (< 0.01 m2) dropped; exact duplicates (same normalised geometry) across tile borders are dropped.

Height (m above ground), first source with a finite value wins, no default is ever used (METHODS 5):
  0 BHM_mean | 1 OHM_mean | 2 DSM_mean - ground (ground = DTM_mean attribute, else mean of the 1.5 m DTM under the
  footprint) | 3 unknown (height_dm = -1). The chosen value must satisfy 0 < h <= 300 m and round to >= 1 dm, else
  unknown (no fall-through to a weaker source).
Attribute names differ per tile; they are matched case-insensitively after stripping "_".

Outputs (identical row order):
  buildings_index.bin  10 B/row: cell u4, pop_share f4, kel u2           (+ buildings_index.json, buildings_kel.json)
  buildings_attrs.bin  10 B/row: z0_cm i2 (mean DTM under footprint), v_mm i2, area_m2 f4, height_dm i2 (-1 unknown)
  buildings_geom.bin / buildings_geom_idx.bin / buildings_geom.json   LOD1 footprints (exterior ring, CCW)
  buildings_meta.bin   4 B/row: height_src u1, flags u1, tile u2 (index into buildings_geom.json "tiles")
"""
import json
import os
import struct
import time
from pathlib import Path

import numpy as np
import pyogrio
import rasterio
import shapely
from pyproj import Transformer
from rasterio import features
from rasterio.windows import Window
from shapely.geometry import shape
from shapely.strtree import STRtree

from pipeline import t01_dem

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "pipeline" / "raw"
OUT = ROOT / "web" / "public" / "data"
TILES_DIR = Path(os.environ.get("SELARAS_BUILDINGS", "/Users/akmal/Downloads/01 HASIL EKSTRAKSI TAPAK BANGUNAN"))
NODATA = -32768
H_MAX_M = 300.0
MIN_AREA_M2 = 0.01  # numerical degeneracy only (zero-area slivers), not a building-size rule
MAX_VERTS = 64
DP_TOL_M = 0.5
INDEX_DTYPE = np.dtype([("cell", "<u4"), ("pop_share", "<f4"), ("kel", "<u2")])
ATTR_DTYPE = np.dtype([("z0_cm", "<i2"), ("v_mm", "<i2"), ("area_m2", "<f4"), ("height_dm", "<i2")])
META_DTYPE = np.dtype([("height_src", "u1"), ("flags", "u1"), ("tile", "<u2")])
SRC_BHM, SRC_OHM, SRC_DSM_DTM, SRC_UNKNOWN = 0, 1, 2, 3
FLAG_REPAIRED, FLAG_SIMPLIFIED_HARD, FLAG_MULTIPART = 1, 2, 4
SOURCE_TEXT = "Dinas Cipta Karya, Tata Ruang dan Pertanahan (CKTRP) DKI Jakarta, ekstraksi tapak bangunan"
_TO_UTM = Transformer.from_crs(4326, 32748, always_xy=True)
_TO_LL = Transformer.from_crs(32748, 4326, always_xy=True)
_CANON = {"bhm": "bhmmean", "ohm": "ohmmean", "dsm": "dsmmean", "dtm": "dtmmean"}


def load_grid() -> dict:
    return json.loads((OUT / "dem.json").read_text())


def norm_name(name: str) -> str:
    """Case-insensitive, underscore-free attribute name: 'BHM__mean', '_DSMmean' -> 'bhmmean', 'dsmmean'."""
    return name.lower().replace("_", "")


def match_fields(columns) -> dict[str, str]:
    """{'bhm'|'ohm'|'dsm'|'dtm': first original column whose normalised name matches}."""
    out: dict[str, str] = {}
    for c in columns:
        n = norm_name(str(c))
        for k, want in _CANON.items():
            if n == want and k not in out:
                out[k] = c
    return out


def resolve_height(bhm, ohm, dsm, ground_attr, ground_fp):
    """Vectorised height rule. Inputs are float arrays (NaN = absent). Returns (height_m with NaN = unknown, src code).

    The first source with a finite value is used; if its value is not in (0, 300] m the building is unknown
    (no fall-through to a weaker source, no default)."""
    bhm, ohm, dsm, ga, gf = (np.asarray(a, dtype="f8") for a in (bhm, ohm, dsm, ground_attr, ground_fp))
    ground = np.where(np.isfinite(ga), ga, gf)
    dd = dsm - ground
    use_b = np.isfinite(bhm)
    use_o = ~use_b & np.isfinite(ohm)
    use_d = ~use_b & ~use_o & np.isfinite(dd)
    h = np.where(use_b, bhm, np.where(use_o, ohm, np.where(use_d, dd, np.nan)))
    src = np.where(use_b, SRC_BHM, np.where(use_o, SRC_OHM, np.where(use_d, SRC_DSM_DTM, SRC_UNKNOWN)))
    bad = ~np.isfinite(h) | (h <= 0) | (h > H_MAX_M) | (np.rint(h * 10.0) <= 0)  # rounds to 0 dm = unknown
    h = np.where(bad, np.nan, h)
    src = np.where(bad, SRC_UNKNOWN, src)
    return h, src.astype(np.uint8)


def height_to_dm(h) -> np.ndarray:
    h = np.asarray(h, dtype="f8")
    dm = np.where(np.isfinite(h), np.rint(h * 10.0), -1)
    return np.where(dm <= 0, -1, dm).astype("<i2")


def tile_paths(ext: tuple[float, float, float, float], root: Path = TILES_DIR) -> tuple[list[tuple[str, Path]], int]:
    """Tiles whose .shp header bbox intersects ext=(xmin, ymin, xmax, ymax). Reads 100 bytes per tile."""
    hit, total = [], 0
    for t in sorted(os.listdir(root)):
        p = root / t / f"{t}_BO.shp"
        if not p.exists():
            continue
        total += 1
        with open(p, "rb") as f:
            hdr = f.read(100)
        xmin, ymin, xmax, ymax = struct.unpack("<4d", hdr[36:68])
        if xmax >= ext[0] and xmin <= ext[2] and ymax >= ext[1] and ymin <= ext[3]:
            hit.append((t, p))
    return hit, total


def read_tile(path: Path):
    """-> (geometry array, dict of float arrays bhm/ohm/dsm/dtm) ; non-polygon / null geometries dropped."""
    import geopandas as gpd
    df = gpd.read_file(path, engine="pyogrio")
    if df.crs is None or df.crs.to_epsg() != 32748:
        raise ValueError(f"{path}: CRS {df.crs} is not EPSG:32748")
    geom = shapely.force_2d(df.geometry.values.copy())
    ok = ~shapely.is_missing(geom)
    cols = match_fields(df.columns)
    attrs = {k: (pd_num(df[cols[k]]) if k in cols else np.full(len(df), np.nan)) for k in _CANON}
    return geom[ok], {k: v[ok] for k, v in attrs.items()}


def pd_num(series) -> np.ndarray:
    import pandas as pd
    return pd.to_numeric(series, errors="coerce").to_numpy(dtype="f8")


def load_kelurahan():
    """Sequential ids 1..N by sorted KDEPUM (stable). Returns (ids, names, geoms UTM)."""
    gj = json.loads((RAW / "admin" / "kelurahan_dki.geojson").read_text())
    feats = sorted((f for f in gj["features"] if f["geometry"]), key=lambda f: f["properties"]["KDEPUM"] or "")
    geoms, names, codes = [], {}, {}
    for i, f in enumerate(feats, 1):
        g = shape(f["geometry"])
        g = shapely.force_2d(g)
        g = shapely.transform(g, lambda a: np.c_[_TO_UTM.transform(a[:, 0], a[:, 1])])
        geoms.append(g if g.is_valid else g.buffer(0))
        p = f["properties"]
        names[i] = p["WADMKD"].title() if p["WADMKD"] else f"kel_{i}"
        codes[i] = {"kdepum": p["KDEPUM"], "kecamatan": p["WADMKC"], "kota": p["WADMKK"]}
    return names, codes, geoms


def polygon_parts(geoms):
    """make_valid every invalid geometry; return (geom array with Polygon/MultiPolygon or None, repaired mask)."""
    geoms = np.asarray(geoms, dtype=object)
    bad = ~shapely.is_valid(geoms)
    fixed = geoms.copy()
    if bad.any():
        fixed[bad] = shapely.make_valid(geoms[bad])
    out = np.empty(len(fixed), dtype=object)
    for i, g in enumerate(fixed):
        if g.geom_type in ("Polygon", "MultiPolygon"):
            out[i] = g
        else:  # GeometryCollection after make_valid: keep the polygonal parts only
            ps = [p for p in shapely.get_parts(g) if p.geom_type in ("Polygon", "MultiPolygon")]
            out[i] = shapely.union_all(ps) if ps else None
    return out, bad


def footprint_dtm_mean(geoms, ids_cen, win_ext, dtm_path, offset_m):
    """Mean DTM (m, + offset) under each footprint using the 1.5 m raster.

    Pass 1 rasterises with cell-centre rule; footprints with no pixel get an all_touched pass; the rest a centroid
    sample. NaN where the DTM has no data. Returns (mean array, n_pass2, n_pass3)."""
    n = len(geoms)
    with rasterio.open(dtm_path) as src:
        win = rasterio.windows.from_bounds(*win_ext, transform=src.transform).round_offsets().round_lengths()
        win = win.intersection(Window(0, 0, src.width, src.height))
        a = src.read(1, window=win).astype("f4")
        tf = src.window_transform(win)
        nd = src.nodata
    a[a == nd] = np.nan
    a[~np.isfinite(a)] = np.nan

    def pass_(sel, all_touched):
        if not len(sel):
            return np.zeros(n + 1), np.zeros(n + 1)
        ids = features.rasterize([(geoms[i], int(i) + 1) for i in sel], out_shape=a.shape, transform=tf, fill=0,
                                 dtype="int32", all_touched=all_touched).ravel()
        v = (ids > 0) & np.isfinite(a.ravel())
        s = np.bincount(ids[v], weights=a.ravel()[v].astype("f8"), minlength=n + 1)
        c = np.bincount(ids[v], minlength=n + 1)
        return s, c

    s, c = pass_(np.arange(n), False)
    miss = np.flatnonzero(c[1:] == 0)
    s2, c2 = pass_(miss, True)
    got2 = c2[1:][miss] > 0
    s[1:][miss] += s2[1:][miss]
    c[1:][miss] += c2[1:][miss]
    mean = np.where(c[1:] > 0, s[1:] / np.maximum(c[1:], 1), np.nan)
    miss3 = np.flatnonzero(~np.isfinite(mean))
    if len(miss3):
        inv = ~tf
        col, row = (np.floor(np.array([inv * (x, y) for x, y in zip(ids_cen[0][miss3], ids_cen[1][miss3])]).T)).astype(int)
        ok = (row >= 0) & (row < a.shape[0]) & (col >= 0) & (col < a.shape[1])
        vals = np.full(len(miss3), np.nan)
        vals[ok] = a[row[ok], col[ok]]
        mean[miss3] = vals
    return mean + offset_m, int(got2.sum()), int(len(miss3))


def simplify_rings(polys, tol=DP_TOL_M, max_verts=MAX_VERTS):
    """Exterior rings (largest part), DP-simplified, CCW, closing vertex dropped, <= max_verts.

    Returns (list of (k,2) arrays, hard mask (needed tolerance > tol), multipart mask)."""
    parts_n = np.array([len(shapely.get_parts(p)) for p in polys])
    main = np.array([max(shapely.get_parts(p), key=lambda q: q.area) if k > 1 else shapely.get_parts(p)[0]
                     for p, k in zip(polys, parts_n)], dtype=object)
    rings = shapely.get_exterior_ring(main)
    rings = shapely.simplify(rings, tol, preserve_topology=True)
    out, hard = [], np.zeros(len(polys), dtype=bool)
    orig = shapely.get_exterior_ring(main)
    for i, r in enumerate(rings):
        t = tol
        c = shapely.get_coordinates(r)
        if len(c) < 4:  # collapsed (tiny sliver): keep the unsimplified ring
            c = shapely.get_coordinates(orig[i])
        while len(c) - 1 > max_verts:
            t *= 1.5
            hard[i] = True
            r2 = shapely.simplify(orig[i], t, preserve_topology=True)
            c2 = shapely.get_coordinates(r2)
            if len(c2) < 4:
                break
            c = c2
        c = c[:-1]
        x, y = c[:, 0], c[:, 1]
        if 0.5 * np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y) < 0:
            c = c[::-1]
        out.append(c)
    return out, hard, parts_n > 1


def build():
    t0 = time.time()
    g = load_grid()
    ox, oy, cell, W, H = float(g["origin_x"]), float(g["origin_y"]), float(g["cell_m"]), g["width"], g["height"]
    offset_m = float(g.get("vertical_offset_m", 0.0))
    dem = np.fromfile(OUT / "dem.bin", dtype="<i2").reshape(H, W)
    sea = np.fromfile(OUT / "sea.bin", dtype="u1").reshape(H, W)
    vel = np.fromfile(OUT / "vel.bin", dtype="<i2").reshape(H, W)
    ext = (ox, oy - H * cell, ox + W * cell, oy)
    tiles, n_tiles_total = tile_paths(ext)

    geoms, att, tile_of, tile_names = [], {k: [] for k in _CANON}, [], []
    n_raw = 0
    for t, p in tiles:
        gm, at = read_tile(p)
        n_raw += len(gm)
        if not len(gm):
            continue
        tile_names.append(t)
        geoms.append(gm)
        for k in _CANON:
            att[k].append(at[k])
        tile_of.append(np.full(len(gm), len(tile_names) - 1, dtype="u2"))
    geoms = np.concatenate(geoms)
    att = {k: np.concatenate(v) for k, v in att.items()}
    tile_of = np.concatenate(tile_of)

    polys, repaired = polygon_parts(geoms)
    keep = np.array([p is not None and not p.is_empty for p in polys])
    n_nonpoly = int((~keep).sum())
    polys, repaired, tile_of = polys[keep], repaired[keep], tile_of[keep]
    att = {k: v[keep] for k, v in att.items()}

    # exact duplicates across tile borders: same normalised geometry
    keys = [hash(w) for w in shapely.to_wkb(shapely.normalize(polys))]
    _, first = np.unique(np.array(keys, dtype=np.int64), return_index=True)
    first = np.sort(first)
    n_dup = len(polys) - len(first)
    polys, repaired, tile_of = polys[first], repaired[first], tile_of[first]
    att = {k: v[first] for k, v in att.items()}

    area = shapely.area(polys)
    cen = shapely.centroid(polys)
    cx, cy = shapely.get_x(cen), shapely.get_y(cen)
    col = np.floor((cx - ox) / cell).astype(np.int64)
    row = np.floor((oy - cy) / cell).astype(np.int64)
    ing = (col >= 0) & (col < W) & (row >= 0) & (row < H) & (area > MIN_AREA_M2)
    cr, cc = np.clip(row, 0, H - 1), np.clip(col, 0, W - 1)
    ing &= (dem[cr, cc] != NODATA) & (sea[cr, cc] == 0)
    n_before_cell = len(polys)
    sel = np.flatnonzero(ing)
    polys, repaired, tile_of, area, cx, cy, col, row = (a[sel] for a in (polys, repaired, tile_of, area, cx, cy, col, row))
    att = {k: v[sel] for k, v in att.items()}
    n = len(polys)

    # ground and z0 from the 1.5 m DTM
    pad = 100.0
    gfp, n_p2, n_p3 = footprint_dtm_mean(polys, (cx, cy), (ext[0] - pad, ext[1] - pad, ext[2] + pad, ext[3] + pad),
                                         t01_dem.DTM_PATH, offset_m)
    h_m, hsrc = resolve_height(att["bhm"], att["ohm"], att["dsm"], att["dtm"], gfp - offset_m)
    z0 = np.where(np.isfinite(gfp), np.rint(gfp * 100.0), dem[row, col]).astype(np.int64)
    z0_fallback = int((~np.isfinite(gfp)).sum())
    z0 = np.clip(z0, -32767, 32767).astype("<i2")
    v = vel[row, col]

    names, codes, kgeoms = load_kelurahan()
    tree = STRtree(kgeoms)
    kel = np.zeros(n, dtype=np.uint16)
    qi, ki = tree.query(shapely.points(cx, cy), predicate="within")
    kel[qi] = np.array(sorted(names))[ki] if len(qi) else 0  # ids are 1..N in order == index+1
    pop_share = np.zeros(n, dtype=np.float32)
    tot = np.bincount(kel, weights=area, minlength=len(names) + 1)
    m = kel > 0
    pop_share[m] = (area[m] / tot[kel[m]]).astype(np.float32)

    idx = np.zeros(n, dtype=INDEX_DTYPE)
    idx["cell"], idx["pop_share"], idx["kel"] = row * W + col, pop_share, kel
    at = np.zeros(n, dtype=ATTR_DTYPE)
    at["z0_cm"], at["v_mm"], at["area_m2"], at["height_dm"] = z0, v, area, height_to_dm(h_m)

    rings, hard, multi = simplify_rings(polys)
    meta = np.zeros(n, dtype=META_DTYPE)
    meta["height_src"], meta["tile"] = hsrc, tile_of
    meta["flags"] = repaired * FLAG_REPAIRED + hard * FLAG_SIMPLIFIED_HARD + multi * FLAG_MULTIPART

    # AOI = computable polygon from the grids (same rule as aoi_boundary.geojson), for aoi_area_frac
    # unsimplified valid-cell union (no simplification, no hole filling); aoi_boundary.geojson is display only
    aoi_utm = t01_dem.aoi_polygon_utm(t01_dem.aoi_mask(dem, sea), {"origin_x": ox, "origin_y": oy, "cell_m": cell},
                                      simplify_m=0.0, hole_min_m2=0.0)
    for i, gk in enumerate(kgeoms, 1):
        codes[i]["aoi_area_frac"] = round(float(gk.intersection(aoi_utm).area / gk.area), 4) if gk.area > 0 else 0.0

    def pct(a):
        return {f"p{q}": round(float(np.percentile(a, q)), 2) for q in (5, 50, 95)} if len(a) else None
    any_src = np.isfinite(att["bhm"]) | np.isfinite(att["ohm"]) | np.isfinite(att["dsm"] - np.where(np.isfinite(att["dtm"]), att["dtm"], gfp - offset_m))
    hs = {name: pct(h_m[hsrc == c]) for c, name in ((0, "BHM_mean"), (1, "OHM_mean"), (2, "DSM-DTM"))}
    stats = {
        "tiles_total": n_tiles_total, "tiles_intersecting": len(tiles), "tiles_with_buildings": len(tile_names),
        "features_read": n_raw, "non_polygon_dropped": n_nonpoly, "repaired_make_valid": int(repaired.sum()),
        "duplicates_dropped": int(n_dup), "after_dedupe": n_before_cell, "dropped_cell_invalid_or_outside": n_before_cell - n,
        "total": n, "kel0": int((kel == 0).sum()), "dki": int((kel > 0).sum()),
        "height_by_source": {name: int((hsrc == c).sum()) for c, name in ((0, "BHM_mean"), (1, "OHM_mean"), (2, "DSM-DTM"), (3, "unknown"))},
        "height_percentiles_m": hs,
        "unknown_no_source_value": int(((hsrc == SRC_UNKNOWN) & ~any_src).sum()),
        "unknown_rejected_by_sanity_rule": int(((hsrc == SRC_UNKNOWN) & any_src).sum()),
        "with_height": int((hsrc != SRC_UNKNOWN).sum()),
        "z0_footprint_pass2_all_touched": n_p2, "z0_centroid_or_cell_fallback": n_p3, "z0_dem_cell_fallback": z0_fallback,
        "rings_over_tolerance": int(hard.sum()), "multipart": int(multi.sum()),
        "z0_nodata": int((z0 == NODATA).sum()), "v_nodata": int((v == NODATA).sum()),
        "kel_count_used": int(len(np.unique(kel[kel > 0]))), "seconds": round(time.time() - t0, 1),
    }
    return idx, at, meta, rings, tile_names, names, codes, stats, (ox, oy, cell, W, H)


def write_geom(rings, meta, tile_names, stats, grid):
    ox, oy, cell, W, H = grid
    lon0, lat0 = _TO_LL.transform(ox, oy - H * cell)  # AOI SW corner
    lon0, lat0 = round(float(lon0), 7), round(float(lat0), 7)
    counts = np.array([len(r) for r in rings], dtype=np.int64)
    off = np.zeros(len(rings) + 1, dtype="<u4")
    off[1:] = np.cumsum(counts)
    xy = np.concatenate(rings)
    lon, lat = _TO_LL.transform(xy[:, 0], xy[:, 1])
    pairs = np.empty((len(xy), 2), dtype="<f4")
    pairs[:, 0], pairs[:, 1] = np.asarray(lon) - lon0, np.asarray(lat) - lat0
    pairs.tofile(OUT / "buildings_geom.bin")
    off.tofile(OUT / "buildings_geom_idx.bin")
    meta.tofile(OUT / "buildings_meta.bin")
    hdr = {
        "count": int(len(rings)), "lon0": lon0, "lat0": lat0, "crs": "EPSG:4326",
        "vertex_count": int(len(xy)),
        "layout": ("buildings_geom.bin: float32 little-endian pairs (dlon, dlat) in degrees relative to (lon0, lat0), 8 bytes/vertex; "
                   "lon = lon0 + dlon, lat = lat0 + dlat. buildings_geom_idx.bin: uint32 little-endian vertex offsets, count+1 entries; "
                   "building i = vertices [idx[i], idx[i+1]). Exterior ring only, CCW, closing vertex dropped, 3..64 vertices, "
                   "Douglas-Peucker 0.5 m (tolerance raised only where > 64 vertices; flag bit 1). Multipart footprints: largest part. "
                   "Row order identical to buildings_index.bin."),
        "meta_file": "buildings_meta.bin",
        "meta_layout": ("row-packed little-endian, 4 bytes/row, same row order: height_src uint8 (0 BHM_mean, 1 OHM_mean, 2 DSM_mean - ground, "
                        "3 unknown), flags uint8 (bit0 = geometry repaired by make_valid, bit1 = simplified with tolerance > 0.5 m to fit 64 vertices, "
                        "bit2 = multipart, largest part drawn), tile uint16 (index into `tiles`)."),
        "height_src_codes": {"0": "BHM_mean", "1": "OHM_mean", "2": "DSM_mean - ground (DTM_mean attribute, else mean 1.5 m DTM under footprint)", "3": "unknown (height_dm = -1)"},
        "tiles": tile_names,
        "source": SOURCE_TEXT, "status_footprint": "Nyata", "status_height": "Indikatif",
        "stats": {k: stats[k] for k in ("total", "height_by_source", "height_percentiles_m", "rings_over_tolerance", "multipart")},
    }
    (OUT / "buildings_geom.json").write_text(json.dumps(hdr, indent=1, ensure_ascii=False))


def write(idx, at, meta, rings, tile_names, names, codes, stats, grid):
    OUT.mkdir(parents=True, exist_ok=True)
    idx.tofile(OUT / "buildings_index.bin")
    at.tofile(OUT / "buildings_attrs.bin")
    hdr = {
        "count": int(len(idx)),
        "fields": [{"name": "cell", "dtype": "uint32"}, {"name": "pop_share", "dtype": "float32"},
                   {"name": "kel", "dtype": "uint16"}],
        "layout": "row-packed, little-endian, no padding, 10 bytes/row (cell u4, pop_share f4, kel u2)",
        "cell_index": "row*width+col on the AOI grid (dem.json); cell of the footprint centroid (valid cell: DTM data and not sea)",
        "kel_zero": "kel 0 = di luar poligon kelurahan DKI (centroid tidak berada di dalam poligon kelurahan mana pun); pop_share = 0",
        "pop_share_rule": "footprint area / total footprint area of its kelurahan buildings inside the AOI; sums to 1 over buildings inside the AOI. Kelurahan population inside the AOI = kel pop x aoi_area_frac (buildings_kel.json; uniform-area assumption; AOI = valid cells: DTM land + sea, unsimplified), then x pop_share per building (METHODS 5)",
        "source": SOURCE_TEXT + " (shp tiles, EPSG:32748); kelurahan boundaries: kelurahan_dki.geojson (DKI, supplied by owner); z0_cm = mean of the 1.5 m DTM under the footprint, v_mm from vel.bin",
        "status": "Indikatif",
        "notes": [
            "Population data not available: no population.json; pop_share only.",
            "Height (m above ground, attribute BHM_mean, else OHM_mean, else DSM_mean minus ground); no default value; <= 0 or > 300 m = unknown (height_dm -1). Source per building in buildings_meta.bin.",
            f"Counts: total {stats['total']}, with height {stats['with_height']}, by source {stats['height_by_source']}, kel 0 {stats['kel0']}, z0 nodata {stats['z0_nodata']}, v nodata {stats['v_nodata']}.",
            "Footprints are an extraction product (not an official cadastral register); attribute schemas differ per tile.",
        ],
        "attrs_sidecar": {
            "file": "buildings_attrs.bin",
            "layout": "row-packed little-endian, 10 bytes/row, same row order",
            "fields": [{"name": "z0_cm", "dtype": "int16", "nodata": NODATA}, {"name": "v_mm", "dtype": "int16", "nodata": NODATA},
                       {"name": "area_m2", "dtype": "float32"}, {"name": "height_dm", "dtype": "int16", "nodata": -1}],
        },
        "stats": {k: v for k, v in stats.items() if k != "height_percentiles_m"} | {"height_percentiles_m": stats["height_percentiles_m"]},
    }
    (OUT / "buildings_index.json").write_text(json.dumps(hdr, indent=1, ensure_ascii=False))
    (OUT / "buildings_kel.json").write_text(json.dumps(
        [{"kel_id": i, "name": n, **codes[i]} for i, n in names.items()], ensure_ascii=False))
    write_geom(rings, meta, tile_names, stats, grid)


def main():
    idx, at, meta, rings, tile_names, names, codes, stats, grid = build()
    write(idx, at, meta, rings, tile_names, names, codes, stats, grid)
    for k, v in stats.items():
        print(f"{k}: {v}")


if __name__ == "__main__":
    main()
