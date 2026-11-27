import json
from pathlib import Path

import numpy as np

from pipeline import validate
from pipeline.t05_buildings import ATTR_DTYPE, INDEX_DTYPE, W, H, parse_height

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "web" / "public" / "data"


def _load():
    h = json.loads((DATA / "buildings_index.json").read_text())
    return h, np.fromfile(DATA / "buildings_index.bin", dtype=INDEX_DTYPE), np.fromfile(DATA / "buildings_attrs.bin", dtype=ATTR_DTYPE)


def test_header_valid_and_sizes():
    h, idx, at = _load()
    assert validate.errors(h, "buildings_index") == []
    assert validate.check_file(DATA / "buildings_index.json") == []
    assert INDEX_DTYPE.itemsize == 10 and ATTR_DTYPE.itemsize == 10
    assert len(idx) == len(at) == h["count"] > 100_000
    assert (DATA / "buildings_index.bin").stat().st_size == h["count"] * 10
    assert h["status"] == "Indikatif"


def test_cells_in_grid_and_pop_share_sums_to_one():
    h, idx, at = _load()
    assert idx["cell"].max() < W * H
    kel = idx["kel"]
    assert (idx["pop_share"][kel == 0] == 0).all()
    assert ((idx["pop_share"] >= 0) & (idx["pop_share"] <= 1)).all()
    sums = np.bincount(kel[kel > 0], weights=idx["pop_share"][kel > 0].astype(np.float64))
    used = np.unique(kel[kel > 0])
    assert len(used) > 0
    assert np.allclose(sums[used], 1.0, atol=1e-4)
    names = json.loads((DATA / "buildings_kel.json").read_text())
    assert {n["kel_id"] for n in names} >= set(used.tolist())


def test_attrs_match_grids_and_no_invented_height():
    h, idx, at = _load()
    dem = np.fromfile(DATA / "dem.bin", dtype="<i2")
    vel = np.fromfile(DATA / "vel.bin", dtype="<i2")
    s = slice(0, None, 997)
    assert (at["z0_cm"][s] == dem[idx["cell"][s]]).all()
    assert (at["v_mm"][s] == vel[idx["cell"][s]]).all()
    assert (at["area_m2"] > 0).all()
    # only explicit OSM height is used: far fewer than levels-tagged buildings are not converted
    assert (at["height_dm"] >= -1).all()
    assert (at["height_dm"] >= 0).sum() == h["stats"]["with_height"]


def test_parse_height():
    assert parse_height({"height": "12"}) == 12.0
    assert parse_height({"height": "7.5 m"}) == 7.5
    assert parse_height({"building:levels": "3"}) is None
    assert parse_height({"height": "tall"}) is None


def test_aoi_area_frac():
    h, idx, at = _load()
    kels = {k["kel_id"]: k for k in json.loads((DATA / "buildings_kel.json").read_text())}
    used = np.unique(idx["kel"][idx["kel"] > 0]).tolist()
    fr = [kels[k]["aoi_area_frac"] for k in used]
    assert all(0 < f <= 1 for f in fr)
    assert max(fr) > 0.99
    assert "OpenStreetMap contributors" in h["source"]
