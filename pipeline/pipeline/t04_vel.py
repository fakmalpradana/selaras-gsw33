"""T04: vertical velocity (vel) and its sigma (vel_sigma) on the 10 m grid.

Input: Lapadat & Hanssen InSAR RUM points (EPSG:23830, up in mm/yr, var_up in (mm/yr)^2).
Method: IDW (power 2) within a limited radius; cells without a point in range are
filled with the median of RUM points inside their kelurahan/desa polygon; else nodata.
See METHODS.md section 2.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin
from scipy.spatial import cKDTree
from shapely.geometry import Point, shape
from shapely.ops import linemerge, polygonize, transform as shp_transform, unary_union
import warnings

warnings.filterwarnings('ignore', category=DeprecationWarning)

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "pipeline" / "raw"
OUT = ROOT / "web" / "public" / "data"

NODATA = -32768


def load_grid() -> tuple[float, float, float, int, int]:
    """AOI grid = header of dem.json (written by T01, already cropped to the DTM extent)."""
    g = json.loads((OUT / "dem.json").read_text())
    return float(g["origin_x"]), float(g["origin_y"]), float(g["cell_m"]), int(g["width"]), int(g["height"])

RUM_SPACING_M = 450.0
# Direct radius = 1.5 x RUM spacing (675 m): every cell inside a RUM footprint has its own centre
# in range (max distance to the centre is the half-diagonal, 318 m) and normally also several
# neighbouring RUM centres, so IDW is smooth; it does not bridge gaps wider than 1.35 km.
RADIUS_M = 1.5 * RUM_SPACING_M
# Tier-2 fill (METHODS.md section 2): 3 x RUM spacing, only for cells still without data after zone fill.
RADIUS2_M = 3.0 * RUM_SPACING_M
IDW_POWER = 2.0


def load_points() -> pd.DataFrame:
    d = pd.read_csv(RAW / "insar" / "jakarta_enu_estimates.csv", usecols=["x_rum", "y_rum", "up", "var_up"])
    d = d.dropna()
    x, y = Transformer.from_crs(23830, 32748, always_xy=True).transform(d.x_rum.values, d.y_rum.values)
    d["x"], d["y"] = x, y
    d["sigma"] = np.sqrt(d.var_up.values)
    return d


def idw(pts: pd.DataFrame, xs: np.ndarray, ys: np.ndarray, radius: float = RADIUS_M):
    """IDW of up and sigma at cell centres; NaN where no point within `radius`."""
    tree = cKDTree(np.c_[pts.x.values, pts.y.values])
    k = 12
    dist, idx = tree.query(np.c_[xs, ys], k=k, distance_upper_bound=radius)
    ok = np.isfinite(dist)
    w = np.where(ok, 1.0 / np.maximum(dist, 1e-6) ** IDW_POWER, 0.0)
    idx = np.where(ok, idx, 0)
    ws = w.sum(1)
    up = (w * pts.up.values[idx]).sum(1) / np.where(ws > 0, ws, np.nan)
    sg = (w * pts.sigma.values[idx]).sum(1) / np.where(ws > 0, ws, np.nan)
    return up, sg


def _osm_polys() -> list[tuple[str, object]]:
    """OSM admin_level=7 relations -> (name, polygon in EPSG:4326)."""
    o = json.loads((RAW / "osm" / "admin_l6_l7.json").read_text())
    out = []
    for e in o["elements"]:
        if e.get("type") != "relation" or e.get("tags", {}).get("admin_level") != "7":
            continue
        lines = [[(p["lon"], p["lat"]) for p in m["geometry"]] for m in e["members"]
                 if m["type"] == "way" and m.get("role") in ("outer", "") and m.get("geometry")]
        if not lines:
            continue
        polys = list(polygonize(linemerge(lines)))
        if polys:
            out.append((e["tags"].get("name", str(e["id"])), unary_union(polys)))
    return out


def zones():
    """Zone geometries in EPSG:32748: DKI kelurahan first, then OSM desa/kelurahan."""
    t = Transformer.from_crs(4326, 32748, always_xy=True).transform
    zs = []
    for f in json.loads((RAW / "admin" / "kelurahan_dki.geojson").read_text())["features"]:
        if f["geometry"]:
            zs.append(("dki:" + str(f["properties"].get("WADMKD")), shp_transform(t, shape(f["geometry"]).buffer(0))))
    n_dki = len(zs)
    for name, g in _osm_polys():
        zs.append(("osm:" + name, shp_transform(t, g.buffer(0))))
    return zs, n_dki


def build():
    ORIGIN_X, ORIGIN_Y, CELL, W, H = load_grid()
    pts = load_points()
    xs = ORIGIN_X + (np.arange(W) + 0.5) * CELL
    ys = ORIGIN_Y - (np.arange(H) + 0.5) * CELL
    gx, gy = np.meshgrid(xs, ys)
    up, sg = idw(pts, gx.ravel(), gy.ravel())
    up, sg = up.reshape(H, W), sg.reshape(H, W)
    direct = np.isfinite(up)

    # fallback zones (DKI first; OSM only where DKI does not cover)
    zs, n_dki = zones()
    tr = from_origin(ORIGIN_X, ORIGIN_Y, CELL, CELL)
    zid = np.zeros((H, W), dtype=np.int32)
    for i, (_, g) in enumerate(zs):
        if g.is_empty:
            continue
        m = features.rasterize([(g, i + 1)], out_shape=(H, W), transform=tr, fill=0, dtype="int32")
        zid = np.where((zid == 0) & (m > 0), m, zid)
    fill_up = np.full((H, W), np.nan)
    fill_sg = np.full((H, W), np.nan)
    ptgeo = [Point(x, y) for x, y in zip(pts.x.values, pts.y.values)]
    n_zone_used = 0
    for i, (_, g) in enumerate(zs):
        sel = (zid == i + 1) & ~direct
        if not sel.any():
            continue
        inside = np.array([g.contains(p) for p in ptgeo])
        if inside.sum() == 0:
            continue
        fill_up[sel] = np.median(pts.up.values[inside])
        fill_sg[sel] = np.median(pts.sigma.values[inside])
        n_zone_used += 1
    zone = ~direct & np.isfinite(fill_up)
    final_up = np.where(direct, up, fill_up)
    final_sg = np.where(direct, sg, fill_sg)

    # tier 2: IDW with 3 x RUM spacing for cells still empty
    rem = ~np.isfinite(final_up)
    up2, sg2 = idw(pts, gx[rem], gy[rem], RADIUS2_M)
    t2 = np.zeros((H, W), dtype=bool)
    t2[rem] = np.isfinite(up2)
    final_up[t2] = up2[np.isfinite(up2)]
    final_sg[t2] = sg2[np.isfinite(up2)]
    nodata = ~np.isfinite(final_up)
    filled = zone | t2

    sea_p = OUT / "sea.bin"
    land_nodata = None
    if sea_p.exists():
        land = np.fromfile(sea_p, "u1").reshape(H, W) == 0
        land_nodata = 100 * (nodata & land).sum() / land.sum()

    def enc(a, scale=1.0):
        r = np.clip(np.rint(a * scale), -32767, 32767)
        return np.where(np.isfinite(a), r, NODATA).astype("<i2")

    stats = {
        "direct_pct": 100 * direct.mean(), "filled_pct": 100 * filled.mean(), "nodata_pct": 100 * nodata.mean(),
        "zone_fill_pct": 100 * zone.mean(), "idw1350_fill_pct": 100 * t2.mean(), "nodata_land_pct": land_nodata,
        "n_zone_used": n_zone_used, "n_points": len(pts), "n_dki_zones": n_dki, "n_zones": len(zs),
    }
    return enc(final_up), enc(final_sg, 100.0), stats


def write(vel, sig, stats):
    ORIGIN_X, ORIGIN_Y, CELL, W, H = load_grid()
    OUT.mkdir(parents=True, exist_ok=True)
    src_common = (
        "Lapadat & Hanssen InSAR 3D RUM velocities 2014-2025 (4TU, doi:10.4121/39e7a39c-d305-425f-b238-1f3a4271dda9 v3), "
        "komponen Up, EPSG:23830 -> EPSG:32748; Sunda Plate Fixed Frame, hanya komponen vertikal datum yang sudah diterapkan penyedia "
        "(tidak diterapkan ulang). "
        f"Metode: IDW pangkat {IDW_POWER:g}, radius {RADIUS_M:g} m (=1,5x spasi RUM 450 m); sel di luar radius diisi median titik RUM "
        "dalam poligon kelurahan (DKI) / OSM admin_level 7 (tingkat 1); lalu IDW radius "
        f"{RADIUS2_M:g} m (3x spasi RUM, tingkat 2); sisanya nodata. "
        f"Cakupan: langsung {stats['direct_pct']:.1f}%, isian zona {stats['zone_fill_pct']:.1f}%, "
        f"isian IDW1350 {stats['idw1350_fill_pct']:.1f}%, nodata {stats['nodata_pct']:.1f}%."
    )
    hdr = dict(width=W, height=H, origin_x=ORIGIN_X, origin_y=ORIGIN_Y, cell_m=int(CELL), crs="EPSG:32748",
               dtype="int16", units="mm/yr", nodata=NODATA,
               vertical_datum="MSL_UHSLC161_na",  # velocity (rate) grid: no absolute height datum; kept for schema
               epoch=None,  # rate averaged over 2014-2025; no single epoch, midpoint 2019.5 would imply a position in time
               status="Nyata" if stats["direct_pct"] > 50 else "Indikatif")
    vel_status = {k: (None if stats[k] is None else round(float(stats[k]), 3))
                  for k in ("direct_pct", "zone_fill_pct", "idw1350_fill_pct", "nodata_pct", "nodata_land_pct")}
    vel_status["method"] = (f"IDW p={IDW_POWER:g} r={RADIUS_M:g} m (direct); median of RUM points per kelurahan/desa polygon (zone); "
                            f"IDW p={IDW_POWER:g} r={RADIUS2_M:g} m (idw1350); else nodata. land = sea.bin==0")
    for name, arr, units, extra in (
            ("vel", vel, "mm/yr", "Kecepatan vertikal, negatif = turun."),
            ("vel_sigma", sig, "0.01 mm/yr", "Simpangan baku = sqrt(var_up) dalam satuan 0,01 mm/thn (nilai mm/thn x 100); IDW pada simpangan baku; isian zona = median sigma titik.")):
        (OUT / f"{name}.bin").write_bytes(arr.tobytes())
        (OUT / f"{name}.json").write_text(json.dumps({"name": name, **hdr, "units": units, "source": extra + " " + src_common,
                        "vel_status": vel_status}, indent=1, ensure_ascii=False))


def main():
    vel, sig, stats = build()
    write(vel, sig, stats)
    print(f"direct {stats['direct_pct']:.2f}%  zone {stats['zone_fill_pct']:.2f}%  idw1350 {stats['idw1350_fill_pct']:.2f}%  "
          f"nodata {stats['nodata_pct']:.2f}%  nodata on land {stats['nodata_land_pct']}")
    print(f"zones used {stats['n_zone_used']}/{stats['n_zones']} (DKI {stats['n_dki_zones']}), points {stats['n_points']}")
    v = vel[vel != NODATA]
    sv = sig[sig != NODATA] / 100.0
    print(f"sigma mm/yr: min {sv.min():.3f} median {np.median(sv):.3f} max {sv.max():.3f}")
    print(f"vel mm/yr: min {v.min()} median {np.median(v)} max {v.max()}")


if __name__ == "__main__":
    main()
