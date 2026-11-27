import json
from pathlib import Path

from pipeline import datasets_registry, validate

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "web" / "public" / "data"
REQUIRED = ["id", "title", "owner", "status", "crs", "vertical_datum", "epoch", "resolution", "source_url", "licence"]


def test_registry_matches_schema_and_files():
    reg = datasets_registry.build(DATA)
    assert validate.errors(reg, "datasets") == []
    ids = [e["id"] for e in reg]
    assert len(ids) == len(set(ids))
    for want in ["dem", "dem_source", "sea", "vel", "vel_sigma", "tide", "slr", "buildings", "methods"]:
        assert want in ids
    for e in reg:
        assert all(k in e for k in REQUIRED)
        assert all((DATA / f).exists() for f in e["files"]), e["id"]


def test_status_copied_from_headers():
    reg = {e["id"]: e for e in datasets_registry.build(DATA)}
    for id_, f in [("dem", "dem"), ("vel", "vel"), ("tide", "tide"), ("slr", "slr"), ("buildings", "buildings_index")]:
        assert reg[id_]["status"] == json.loads((DATA / f"{f}.json").read_text())["status"]
    assert reg["dem"]["status"] == "Sintetis"


def test_optional_absent_not_listed():
    ids = {e["id"] for e in datasets_registry.build(DATA)}
    assert ("population" in ids) == (DATA / "population.json").exists()
    assert ("structures" in ids) == (DATA / "structures.geojson").exists()


def test_committed_file_in_sync_and_valid():
    assert json.loads((DATA / "datasets.json").read_text()) == datasets_registry.build(DATA)
    assert validate.check_file(DATA / "datasets.json") == []
