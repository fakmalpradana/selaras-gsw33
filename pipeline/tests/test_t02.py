import json
from pathlib import Path

from pipeline import t02_tide, validate

TIDE = Path(__file__).resolve().parents[2] / "web" / "public" / "data" / "tide.json"


def test_tide_valid_and_ordered():
    assert TIDE.exists(), 'run: uv run python -m pipeline.t02_tide'
    d = json.loads(TIDE.read_text())
    assert validate.errors(d, "tide") == []
    lv = d["levels_m"]
    assert lv["LAT"] < lv["MLLW"] < 0 < lv["MHHW"] <= lv["HAT"]
    assert lv["MHWS"] > 0
    for k in ("K1", "O1", "M2", "S2"):
        assert d["constituents"][k]["amp_m"] > 0


def test_tide_type_thresholds():
    assert t02_tide.tide_type(0.2) == "semidiurnal"
    assert t02_tide.tide_type(1.0) == "mixed_mainly_semidiurnal"
    assert t02_tide.tide_type(2.0) == "mixed_mainly_diurnal"
    assert t02_tide.tide_type(3.5) == "diurnal"
