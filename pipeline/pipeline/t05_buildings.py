"""T05a: building index (OSM footprints) -> buildings_index.bin/.json, buildings_attrs.bin, buildings_kel.json.

Per building: grid cell of centroid, dasymetric pop_share (footprint area / total footprint area of its
kelurahan; METHODS.md section 5), kelurahan id. Population itself is NOT available yet: pop = pop_share x kel pop
is to be applied when population.json exists. No per-floor height is given in METHODS.md, so height stays null
unless OSM carries an explicit `height` tag.

buildings_index.bin: row-packed little-endian, no padding, 10 bytes/row: cell uint32, pop_share float32, kel uint16.
buildings_attrs.bin (sidecar for the future 3D Tiles): row-packed little-endian, 10 bytes/row, same row order:
  z0_cm int16, v_mm int16 (nodata -32768), area_m2 float32, height_dm int16 (-1 = unknown).
"""
import json
import re
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import Polygon, shape
from shapely.ops import linemerge, polygonize, unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "pipeline" / "raw"
OUT = ROOT / "web" / "public" / "data"
_G = json.loads((OUT / "dem.json").read_text())
ORIGIN_X, ORIGIN_Y, CELL, W, H = float(_G["origin_x"]), float(_G["origin_y"]), float(_G["cell_m"]), _G["width"], _G["height"]
NODATA = -32768
INDEX_DTYPE = np.dtype([("cell", "<u4"), ("pop_share", "<f4"), ("kel", "<u2")])
ATTR_DTYPE = np.dtype([("z0_cm", "<i2"), ("v_mm", "<i2"), ("area_m2", "<f4"), ("height_dm", "<i2")])
_TO_UTM = Transformer.from_crs(4326, 32748, always_xy=True)


def _ring(geom) -> list[tuple[float, float]]:
    x, y = _TO_UTM.transform([p["lon"] for p in geom], [p["lat"] for p in geom])
    return list(zip(x, y))


def parse_height(tags: dict) -> float | None:
    """Explicit OSM height in metres, else None (no per-floor default in METHODS.md)."""
    m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*(m)?\s*$", tags.get("height", ""))
    return float(m.group(1)) if m else None


def element_polygon(e: dict):
    if e["type"] == "way":
        r = _ring(e["geometry"])
        if len(r) < 4 or r[0] != r[-1]:
            return None
        p = Polygon(r)
    else:
        outers = [m for m in e.get("members", []) if m["role"] == "outer" and m.get("geometry")]
        inners = [m for m in e.get("members", []) if m["role"] == "inner" and m.get("geometry")]
        from shapely.geometry import LineString
        def polys(ms):
            return unary_union(list(polygonize(linemerge([LineString(_ring(m["geometry"])) for m in ms])))) if ms else None
        o, i = polys(outers), polys(inners)
        if o is None or o.is_empty:
            return None
        p = o.difference(i) if i is not None and not i.is_empty else o
    if not p.is_valid:
        p = p.buffer(0)
    return None if p.is_empty else p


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


def build():
    aoi = json.loads((ROOT / "contracts" / "aoi.geojson").read_text())["features"][0]["geometry"]
    aoi_utm = shapely.transform(shape(aoi), lambda a: np.c_[_TO_UTM.transform(a[:, 0], a[:, 1])])
    elems = json.loads((RAW / "osm" / "buildings.json").read_text())["elements"]
    polys, heights, levels_only = [], [], 0
    for e in elems:
        p = element_polygon(e)
        if p is None:
            continue
        polys.append(p)
        t = e.get("tags", {})
        h = parse_height(t)
        heights.append(h)
        levels_only += h is None and "building:levels" in t
    n_parsed = len(polys)
    arr = np.array(polys, dtype=object)
    clipped = shapely.intersection(arr, aoi_utm)
    keep = ~shapely.is_empty(clipped)
    clipped, heights = clipped[keep], [h for h, k in zip(heights, keep) if k]
    area = shapely.area(clipped)
    cen = shapely.centroid(clipped)
    cx, cy = shapely.get_x(cen), shapely.get_y(cen)
    col = np.floor((cx - ORIGIN_X) / CELL).astype(np.int64)
    row = np.floor((ORIGIN_Y - cy) / CELL).astype(np.int64)
    ingrid = (col >= 0) & (col < W) & (row >= 0) & (row < H) & (area > 0)
    clipped, area, cen, col, row = clipped[ingrid], area[ingrid], cen[ingrid], col[ingrid], row[ingrid]
    heights = [h for h, k in zip(heights, ingrid) if k]
    names, codes, kgeoms = load_kelurahan()
    tree = STRtree(kgeoms)
    kel = np.zeros(len(cen), dtype=np.uint16)
    qi, ki = tree.query(cen, predicate="within")
    kel[qi] = np.array(sorted(names))[ki] if len(qi) else 0  # ids are 1..N in order == index+1
    dem = np.fromfile(OUT / "dem.bin", dtype="<i2").reshape(H, W)
    vel = np.fromfile(OUT / "vel.bin", dtype="<i2").reshape(H, W)
    z0, v = dem[row, col], vel[row, col]
    pop_share = np.zeros(len(cen), dtype=np.float32)
    tot = np.bincount(kel, weights=area, minlength=len(names) + 1)
    m = kel > 0
    pop_share[m] = (area[m] / tot[kel[m]]).astype(np.float32)
    idx = np.zeros(len(cen), dtype=INDEX_DTYPE)
    idx["cell"], idx["pop_share"], idx["kel"] = row * W + col, pop_share, kel
    at = np.zeros(len(cen), dtype=ATTR_DTYPE)
    at["z0_cm"], at["v_mm"], at["area_m2"] = z0, v, area
    at["height_dm"] = [-1 if h is None else int(round(h * 10)) for h in heights]
    stats = {
        "parsed": n_parsed, "total": len(idx), "with_height": int(sum(h is not None for h in heights)),
        "levels_only_no_height": int(levels_only), "kel0": int((kel == 0).sum()), "dki": int((kel > 0).sum()),
        "z0_nodata": int((z0 == NODATA).sum()), "v_nodata": int((v == NODATA).sum()),
        "kel_count_used": int(len(np.unique(kel[kel > 0]))),
    }
    for i, g in enumerate(kgeoms, 1):
        codes[i]["aoi_area_frac"] = round(float(g.intersection(aoi_utm).area / g.area), 4) if g.area > 0 else 0.0
    return idx, at, names, codes, stats


def write(idx, at, names, codes, stats):
    OUT.mkdir(parents=True, exist_ok=True)
    idx.tofile(OUT / "buildings_index.bin")
    at.tofile(OUT / "buildings_attrs.bin")
    hdr = {
        "count": int(len(idx)),
        "fields": [{"name": "cell", "dtype": "uint32"}, {"name": "pop_share", "dtype": "float32"},
                   {"name": "kel", "dtype": "uint16"}],
        "layout": "row-packed, little-endian, no padding, 10 bytes/row (cell u4, pop_share f4, kel u2)",
        "cell_index": "row*width+col on the AOI grid (dem.json); centroid of footprint clipped to AOI",
        "kel_zero": "kel 0 = centroid outside known DKI kelurahan (e.g. Bekasi side); pop_share = 0",
        "pop_share_rule": "footprint area / total footprint area of its kelurahan buildings inside the AOI; sums to 1 over buildings inside the AOI. Kelurahan population inside the AOI = kel pop x aoi_area_frac (buildings_kel.json; uniform-area assumption), then x pop_share per building (METHODS 5)",
        "source": "© OpenStreetMap contributors (ODbL), Overpass 2026-11-26; kelurahan boundaries: kelurahan_dki.geojson (DKI, supplied by owner); z0_cm from dem.bin, v_mm from vel.bin",
        "status": "Indikatif",
        "notes": [
            "Population data not available: no population.json; pop_share only.",
            "Height: only explicit OSM `height` (m) is used; METHODS.md gives no per-floor value so building:levels is NOT converted and height stays null otherwise.",
            f"Counts: total {stats['total']}, with explicit height {stats['with_height']}, levels-only (height null) {stats['levels_only_no_height']}, kel 0 {stats['kel0']}, z0 nodata {stats['z0_nodata']}, v nodata {stats['v_nodata']}.",
            "OSM completeness varies; footprints are not an official register.",
        ],
        "attrs_sidecar": {
            "file": "buildings_attrs.bin",
            "layout": "row-packed little-endian, 10 bytes/row, same row order",
            "fields": [{"name": "z0_cm", "dtype": "int16", "nodata": NODATA}, {"name": "v_mm", "dtype": "int16", "nodata": NODATA},
                       {"name": "area_m2", "dtype": "float32"}, {"name": "height_dm", "dtype": "int16", "nodata": -1}],
        },
        "stats": stats,
    }
    (OUT / "buildings_index.json").write_text(json.dumps(hdr, indent=1, ensure_ascii=False))
    (OUT / "buildings_kel.json").write_text(json.dumps(
        [{"kel_id": i, "name": n, **codes[i]} for i, n in names.items()], ensure_ascii=False))


def main():
    idx, at, names, codes, stats = build()
    write(idx, at, names, codes, stats)
    for k, v in stats.items():
        print(f"{k}: {v}")


if __name__ == "__main__":
    main()
