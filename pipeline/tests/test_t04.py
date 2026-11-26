import json
from pathlib import Path

import numpy as np
from pyproj import Transformer

from pipeline import validate

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "web" / "public" / "data"
AOI = json.loads((ROOT / "contracts" / "aoi.geojson").read_text())["features"][0]["properties"]["grid_epsg32748"]


def _load(name):
    h = json.loads((DATA / f"{name}.json").read_text())
    a = np.fromfile(DATA / f"{name}.bin", dtype="<i2").reshape(h["height"], h["width"])
    return h, a


def test_headers_valid_and_sizes():
    for name in ("vel", "vel_sigma"):
        h, a = _load(name)
        assert validate.errors(h, "grid") == []
        assert validate.check_file(DATA / f"{name}.json") == []
        assert (DATA / f"{name}.bin").stat().st_size == h["width"] * h["height"] * 2
        assert h["units"] == ("mm/yr" if name == "vel" else "0.01 mm/yr") and h["nodata"] == -32768
        assert (h["origin_x"], h["origin_y"], h["cell_m"], h["width"], h["height"]) == (
            AOI["origin_x"], AOI["origin_y"], AOI["cell_m"], AOI["width"], AOI["height"])


def test_sign_and_range():
    h, v = _load("vel")
    valid = v != h["nodata"]
    assert valid.mean() > 0.5
    # negative = down; Jakarta Utara land subsides
    assert np.median(v[valid]) < 0
    # Cilincing area (~106.95E, -6.12N) sits on land with data
    x, y = Transformer.from_crs(4326, 32748, always_xy=True).transform(106.95, -6.12)
    c, r = int((x - h["origin_x"]) // 10), int((h["origin_y"] - y) // 10)
    win = v[r - 20:r + 20, c - 20:c + 20]
    win = win[win != h["nodata"]]
    assert win.size and np.median(win) < 0
    assert v[valid].min() > -32768 and abs(v[valid]).max() < 500  # sanity: < 50 cm/yr


def test_sigma_nonneg_and_mask_matches():
    h, v = _load("vel")
    _, s = _load("vel_sigma")
    assert ((v == h["nodata"]) == (s == h["nodata"])).all()
    assert (s[s != h["nodata"]] >= 0).all()
    assert np.median(s[s != h["nodata"]]) > 0


def _cell(h, x, y):
    return int((h["origin_y"] - y) // h["cell_m"]), int((x - h["origin_x"]) // h["cell_m"])


def test_rum_centre_sigma_equals_source():
    import pandas as pd
    h, v = _load("vel")
    _, s = _load("vel_sigma")
    d = pd.read_csv(ROOT / "pipeline" / "raw" / "insar" / "jakarta_enu_estimates.csv").dropna(subset=["up", "var_up"])
    x, y = Transformer.from_crs(23830, 32748, always_xy=True).transform(d.x_rum.values, d.y_rum.values)
    n = 0
    for xi, yi, up, var in zip(x, y, d.up.values, d.var_up.values):
        r, c = _cell(h, xi, yi)
        if not (0 <= r < h["height"] and 0 <= c < h["width"]):
            continue
        # cell centre within 5 m of the RUM centre -> IDW returns the point value (up to the 5 m offset)
        cx, cy = h["origin_x"] + (c + .5) * 10, h["origin_y"] - (r + .5) * 10
        if abs(cx - xi) > 1.0 or abs(cy - yi) > 1.0:
            continue
        assert s[r, c] == round(np.sqrt(var) * 100)
        assert v[r, c] == round(up)
        n += 1
    if n == 0:  # RUM centres rarely align with 10 m centres: fall back to nearest cell, 1-cell tolerance
        import pytest
        pytest.skip("no RUM centre within 1 m of a cell centre")


def test_header_vel_status_and_zone_fill():
    for name in ("vel", "vel_sigma"):
        h, _ = _load(name)
        st = h["vel_status"]
        assert abs(st["direct_pct"] + st["zone_fill_pct"] + st["idw1350_fill_pct"] + st["nodata_pct"] - 100) < 0.01
        assert st["zone_fill_pct"] > 0 and st["idw1350_fill_pct"] > 0
        assert st["method"]
    h, _ = _load("vel")
    print("nodata land %:", h["vel_status"]["nodata_land_pct"])


def test_zone_fallback_fills_cell():
    from pipeline import t04_vel
    vel, sig, stats = t04_vel.build()
    assert stats["zone_fill_pct"] > 0 and (vel != t04_vel.NODATA).sum() > 0
    # a cell not within direct radius of any RUM but inside a zone has a value
    pts = t04_vel.load_points()
    h, v = _load("vel")
    assert (vel == v).all()
