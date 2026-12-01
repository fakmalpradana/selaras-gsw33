import json
from pathlib import Path

import numpy as np

from pipeline import validate
from pipeline.t05_buildings import (ATTR_DTYPE, INDEX_DTYPE, META_DTYPE, height_to_dm, match_fields, norm_name,
                                    resolve_height)

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "web" / "public" / "data"
GRID = json.loads((DATA / "dem.json").read_text())
W, H = GRID["width"], GRID["height"]


def _load():
    h = json.loads((DATA / "buildings_index.json").read_text())
    return h, np.fromfile(DATA / "buildings_index.bin", dtype=INDEX_DTYPE), np.fromfile(DATA / "buildings_attrs.bin", dtype=ATTR_DTYPE)


# ---- field-name matching ----
def test_field_name_variants_match():
    assert norm_name("BHM__mean") == "bhmmean" and norm_name("_DSMmean") == "dsmmean"
    for v in ("BHM_mean", "BHMmean", "BHM__mean", "BHM_MEAN", "bhm_Mean"):
        assert match_fields(["id", v, "SLOPE_mean"]) == {"bhm": v}
    for v in ("OHM_mean", "ohmmean"):
        assert match_fields([v]) == {"ohm": v}
    for v in ("DSM_mean", "_DSMmean", "DSMmean"):
        assert match_fields([v]) == {"dsm": v}
    assert match_fields(["DTM_mean", "ASPECT_mea"]) == {"dtm": "DTM_mean"}


def test_field_matching_ignores_look_alikes():
    cols = ["BHM_stdev", "BHM_max", "SLOPE_mean", "_mean", "Slope_mean", "id", "luas bo", "DSM_mean_x"]
    assert match_fields(cols) == {}
    assert match_fields(["BHMmean", "BHM_mean"]) == {"bhm": "BHMmean"}  # first one wins


# ---- height priority and sanity ----
def _h(bhm=np.nan, ohm=np.nan, dsm=np.nan, ga=np.nan, gf=np.nan):
    h, s = resolve_height([bhm], [ohm], [dsm], [ga], [gf])
    return (None if np.isnan(h[0]) else float(h[0])), int(s[0])


def test_height_priority():
    assert _h(bhm=6.0, ohm=9.0, dsm=20.0, ga=1.0) == (6.0, 0)
    assert _h(ohm=9.0, dsm=20.0, ga=1.0) == (9.0, 1)
    assert _h(dsm=7.5, ga=2.0, gf=3.0) == (5.5, 2)          # DTM_mean attribute preferred over the raster mean
    assert _h(dsm=7.5, gf=3.0) == (4.5, 2)                  # raster mean when no attribute
    assert _h() == (None, 3)
    assert _h(dsm=7.5) == (None, 3)                         # no ground -> unknown, never a default


def test_height_sanity_rule_no_fallthrough():
    assert _h(bhm=0.0, ohm=5.0) == (None, 3)
    assert _h(bhm=-3.0) == (None, 3)
    assert _h(bhm=0.04, ohm=5.0) == (None, 3)               # rounds to 0 dm -> unknown, no fall-through
    assert _h(bhm=0.06) == (0.06, 0)
    assert _h(bhm=300.0) == (300.0, 0)
    assert _h(bhm=300.1, ohm=5.0) == (None, 3)
    assert _h(dsm=5.0, ga=9.0) == (None, 3)                 # DSM below ground -> negative -> unknown
    assert _h(dsm=1000.0, ga=1.0) == (None, 3)
    assert height_to_dm([None, 5.04, np.nan, 0.04, 0.06]).tolist() == [-1, 50, -1, -1, 1]


# ---- outputs ----
def test_header_valid_and_sizes():
    h, idx, at = _load()
    assert validate.errors(h, "buildings_index") == []
    assert validate.check_file(DATA / "buildings_index.json") == []
    assert validate.check_file(DATA / "buildings_geom.json") == []
    assert INDEX_DTYPE.itemsize == 10 and ATTR_DTYPE.itemsize == 10 and META_DTYPE.itemsize == 4
    assert len(idx) == len(at) == h["count"] > 100_000
    assert (DATA / "buildings_index.bin").stat().st_size == h["count"] * 10
    assert (DATA / "buildings_meta.bin").stat().st_size == h["count"] * 4
    assert h["status"] == "Indikatif"


def test_cells_valid_and_pop_share_sums_to_one():
    h, idx, at = _load()
    assert idx["cell"].max() < W * H
    dem = np.fromfile(DATA / "dem.bin", "<i2")
    sea = np.fromfile(DATA / "sea.bin", "u1")
    assert (dem[idx["cell"]] != GRID["nodata"]).all() and (sea[idx["cell"]] == 0).all()
    kel = idx["kel"]
    assert (idx["pop_share"][kel == 0] == 0).all()
    assert ((idx["pop_share"] >= 0) & (idx["pop_share"] <= 1)).all()
    sums = np.bincount(kel[kel > 0], weights=idx["pop_share"][kel > 0].astype(np.float64))
    used = np.unique(kel[kel > 0])
    assert len(used) > 0
    assert np.allclose(sums[used], 1.0, atol=1e-4)
    names = json.loads((DATA / "buildings_kel.json").read_text())
    assert {n["kel_id"] for n in names} >= set(used.tolist())


def test_attrs_and_height_source_consistent():
    h, idx, at = _load()
    meta = np.fromfile(DATA / "buildings_meta.bin", dtype=META_DTYPE)
    vel = np.fromfile(DATA / "vel.bin", dtype="<i2")
    assert (at["v_mm"][::997] == vel[idx["cell"][::997]]).all()
    assert (at["area_m2"] > 0).all()
    known = at["height_dm"] >= 0
    assert ((meta["height_src"] != 3) == known).all()      # unknown <=> height_dm -1 <=> source 3
    assert (at["height_dm"] >= -1).all() and (at["height_dm"][known] >= 1).all() and (at["height_dm"][known] <= 3000).all()
    assert set(np.unique(meta["height_src"])) <= {0, 1, 2, 3}
    med = np.median(at["height_dm"][meta["height_src"] == 0]) / 10
    assert 3 <= med <= 30  # BHM must be metres of building height
    assert meta["tile"].max() < len(json.loads((DATA / "buildings_geom.json").read_text())["tiles"])
    assert abs(sum(h["stats"]["height_by_source"].values()) - h["count"]) == 0


def test_geometry_files_consistent_ccw_and_limits():
    g = json.loads((DATA / "buildings_geom.json").read_text())
    n = g["count"]
    assert n == json.loads((DATA / "buildings_index.json").read_text())["count"]
    off = np.fromfile(DATA / "buildings_geom_idx.bin", "<u4")
    xy = np.fromfile(DATA / "buildings_geom.bin", "<f4").reshape(-1, 2).astype("f8")
    assert len(off) == n + 1 and off[0] == 0 and off[-1] == len(xy)
    k = np.diff(off.astype(np.int64))
    assert k.min() >= 3 and k.max() <= 64
    nxt = np.arange(len(xy)) + 1
    nxt[off[1:] - 1] = off[:-1]
    area2 = np.add.reduceat(xy[:, 0] * xy[nxt, 1] - xy[nxt, 0] * xy[:, 1], off[:-1])
    assert (area2 > 0).all()  # CCW
    lon = g["lon0"] + xy[:, 0]
    lat = g["lat0"] + xy[:, 1]
    assert 106.8 < lon.min() and lon.max() < 107.1 and -6.2 < lat.min() and lat.max() < -6.0
    reg = {e["id"]: e for e in json.loads((DATA / "datasets.json").read_text())}
    assert reg["buildings_dcktrp"]["status_footprint"] == "Nyata" and reg["buildings_dcktrp"]["status_height"] == "Indikatif"
    assert g["status_footprint"] == "Nyata" and g["status_height"] == "Indikatif" and "CKTRP" in g["source"]
