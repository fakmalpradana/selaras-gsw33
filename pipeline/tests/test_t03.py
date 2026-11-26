import json
from pathlib import Path

from pipeline import t03_slr, validate

ROOT = Path(__file__).resolve().parents[2]
SLR = ROOT / "web" / "public" / "data" / "slr.json"


def _data():
    return json.loads(SLR.read_text())


def test_valid_schema():
    assert validate.errors(_data(), "slr") == []


def test_quantile_order():
    for ssp, q in _data()["ssp"].items():
        for a, b, c in zip(q["p17"], q["p50"], q["p83"]):
            assert a <= b <= c, ssp


def test_ssp585_p50_monotone():
    p50 = _data()["ssp"]["ssp585"]["p50"]
    assert all(x <= y for x, y in zip(p50, p50[1:]))


def test_location_near_aoi_and_units_metres():
    d = _data()
    lat0, lon0 = t03_slr.aoi_centroid()
    assert t03_slr.dist_km(d["location"]["lat"], d["location"]["lon"], lat0, lon0) < 50
    assert 0.2 < d["ssp"]["ssp585"]["p50"][-1] < 3  # metres, not mm
