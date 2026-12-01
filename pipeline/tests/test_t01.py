import json
from collections import deque

import numpy as np

from pipeline import t01_dem, validate

DATA = t01_dem.OUT


def _hdr(name):
    return json.loads((DATA / f"{name}.json").read_text())


def test_headers_valid_and_sizes():
    for name, nbytes in (("dem", 2), ("sea", 1)):
        h = _hdr(name)
        assert validate.errors(h, "grid") == []
        assert h["cell_m"] == 10 and h["width"] <= 1555 and h["height"] <= 1113
        assert h["origin_x"] % 10 == 0 and h["origin_y"] % 10 == 0
        assert (DATA / f"{name}.bin").stat().st_size == h["width"] * h["height"] * nbytes
    d = _hdr("dem")
    assert d["status"] == "Sintetis" and d["epoch"] is None
    assert d["vertical_datum"] == "MSL_UHSLC161_unverified"
    assert "no tie point" in d["source"] and "not fit for rob decisions" in d["source"]
    assert "DTM 1.5 m" in d["source"] and "no DEMNAS" in d["source"]
    s = _hdr("dem_source")
    assert validate.errors(s, "grid") == []
    assert s["units"] == "code" and s["dtype"] == "uint8" and s["nodata"] is None
    assert (DATA / "dem_source.bin").stat().st_size == s["width"] * s["height"]


def test_land_valid_only_where_dtm_and_cropped_tight():
    h = _hdr("dem")
    dem = np.fromfile(DATA / "dem.bin", "<i2").reshape(h["height"], h["width"])
    sea = np.fromfile(DATA / "sea.bin", "u1").reshape(h["height"], h["width"])
    land = sea == 0
    cov = h["coverage"]
    assert abs(cov["dtm_pct"] + cov["none_pct"] - 100) < 0.05
    assert (land & (dem != h["nodata"])).sum() > 0
    # crop is tight: DTM-valid land touches the west, east and south edges of the grid
    valid = land & (dem != h["nodata"])
    assert valid[:, 0].any() and valid[:, -1].any() and valid[-1].any()
    assert "reclaimed_nodata" not in h and "dtm_minus_demnas_overlap" not in h


def test_sea_connected_to_north_edge():
    h = _hdr("sea")
    sea = np.fromfile(DATA / "sea.bin", "u1").reshape(h["height"], h["width"])
    assert set(np.unique(sea)) <= {0, 1}
    assert sea[0].any()
    seen = np.zeros(sea.shape, bool)
    q = deque((0, c) for c in np.flatnonzero(sea[0]))
    for _, c in q:
        seen[0, c] = True
    while q:
        r, c = q.popleft()
        for rr, cc in ((r + 1, c), (r - 1, c), (r, c + 1), (r, c - 1)):
            if 0 <= rr < sea.shape[0] and 0 <= cc < sea.shape[1] and sea[rr, cc] and not seen[rr, cc]:
                seen[rr, cc] = True
                q.append((rr, cc))
    assert seen[sea == 1].all()
    assert 0 < sea.mean() < 1


def test_offset_applied():
    z = np.array([[1.234, np.nan]], dtype=np.float32)
    assert t01_dem.to_cm(z, 0.0).tolist() == [[123, -32768]]
    assert t01_dem.to_cm(z, 0.5).tolist() == [[173, -32768]]


def test_dem_source_is_all_dtm():
    h = _hdr("dem")
    shp = (h["height"], h["width"])
    dem = np.fromfile(DATA / "dem.bin", "<i2").reshape(shp)
    src = np.fromfile(DATA / "dem_source.bin", "u1").reshape(shp)
    assert set(np.unique(src)) <= {0, 1}
    assert ((src == 1) == (dem != h["nodata"])).all()
    assert "DEMNAS" not in _hdr("dem_source")["source"].replace("no DEMNAS", "")


def test_aoi_boundary_polygon():
    gj = json.loads((DATA / "aoi_boundary.geojson").read_text())
    f = gj["features"][0]
    assert f["properties"]["name"] == "Batas AOI prototipe" and f["properties"]["status"] == "Indikatif" and f["properties"]["rule"]
    assert f["geometry"]["type"] in ("Polygon", "MultiPolygon")
    xs = [c[0] for ring in (f["geometry"]["coordinates"] if f["geometry"]["type"] == "Polygon" else sum(f["geometry"]["coordinates"], [])) for c in ring]
    assert 106.8 < min(xs) and max(xs) < 107.1  # WGS84 degrees


def test_aoi_polygon_drops_small_holes_and_covers_mask():
    m = np.ones((40, 40), bool)
    m[10:12, 10:12] = False   # 4 cells x 100 m2 = 400 m2 < 1 ha hole
    m[20:35, 20:35] = False   # 225 cells = 2.25 ha hole
    g = {"origin_x": 0.0, "origin_y": 400.0, "cell_m": 10}
    p = t01_dem.aoi_polygon_utm(m, g, simplify_m=0.0)
    assert len(p.interiors) == 1 and abs(p.area - (400 * 400 - 15 * 15 * 100)) < 1


def test_crop_window_keeps_north_edge():
    v = np.zeros((10, 12), bool)
    v[3:6, 4:9] = True
    assert t01_dem.crop_window(v) == (0, 6, 4, 9)
    g = t01_dem.crop_grid({"origin_x": 100.0, "origin_y": 500.0, "cell_m": 10, "width": 12, "height": 10}, (0, 6, 4, 9))
    assert g == {"origin_x": 140.0, "origin_y": 500.0, "cell_m": 10, "width": 5, "height": 6}
