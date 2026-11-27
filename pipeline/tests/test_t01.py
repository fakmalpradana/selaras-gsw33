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
        assert (h["width"], h["height"], h["cell_m"]) == (1555, 1113, 10)
        assert (DATA / f"{name}.bin").stat().st_size == h["width"] * h["height"] * nbytes
    d = _hdr("dem")
    assert d["status"] == "Sintetis" and d["epoch"] is None
    assert d["vertical_datum"] == "MSL_UHSLC161_unverified"
    assert "no tie point" in d["source"] and "not fit for rob decisions" in d["source"]
    assert "DTM 1.5 m" in d["source"] and "DEMNAS" in d["source"]
    s = _hdr("dem_source")
    assert validate.errors(s, "grid") == []
    assert s["units"] == "code" and s["dtype"] == "uint8" and s["nodata"] is None
    assert (DATA / "dem_source.bin").stat().st_size == s["width"] * s["height"]


def test_dem_nodata_land_excluding_reclaimed_under_5pct():
    h = _hdr("dem")
    dem = np.fromfile(DATA / "dem.bin", "<i2").reshape(h["height"], h["width"])
    sea = np.fromfile(DATA / "sea.bin", "u1").reshape(h["height"], h["width"])
    land = sea == 0
    recl = h["reclaimed_nodata"]
    nd = int((dem[land] == h["nodata"]).sum())
    assert nd >= recl["cells"] > 0 and recl["band_m"][0] < recl["band_m"][1]
    assert (nd - recl["cells"]) / land.sum() < 0.05
    assert "METHODS 7.5" in h["source"] and "EGM2008" not in h["source"]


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


def _arrays():
    h = _hdr("dem")
    shp = (h["height"], h["width"])
    dem = np.fromfile(DATA / "dem.bin", "<i2").reshape(shp)
    src = np.fromfile(DATA / "dem_source.bin", "u1").reshape(shp)
    sea = np.fromfile(DATA / "sea.bin", "u1").reshape(shp)
    return h, dem, src, sea


def test_source_codes_consistent_and_reclaimed_only_demnas():
    h, dem, src, sea = _arrays()
    assert set(np.unique(src)) <= {0, 1, 2}
    assert (dem[src == 0] == h["nodata"]).all()  # code 0 <=> nodata
    assert (dem[src != 0] != h["nodata"]).all()
    land = sea == 0
    cov = h["coverage"]
    assert abs(cov["dtm_pct"] + cov["demnas_pct"] + cov["none_pct"] - 100) < 0.05
    # every land nodata cell is a DEMNAS reclaimed cell; DTM cells are never nodata
    assert not ((src == 1) & (dem == h["nodata"])).any()
    assert (land & (src == 0)).sum() == h["reclaimed_nodata"]["cells"]
    assert h["dtm_minus_demnas_overlap"]["applied_as_correction"] is False
    assert h["dtm_minus_demnas_overlap"]["median_m"] is not None


def test_merge_sources_dtm_priority():
    nd = t01_dem.NODATA
    dtm = np.array([[100, nd, nd]], dtype=np.int16)
    dn = np.array([[50, 60, nd]], dtype=np.int16)
    dem, src = t01_dem.merge_sources(dtm, dn)
    assert dem.tolist() == [[100, 60, nd]] and src.tolist() == [[1, 2, 0]]
