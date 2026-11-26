from pathlib import Path

from pipeline import methods_export, validate

ROOT = Path(__file__).resolve().parents[2]


def test_methods_export_valid_and_refs_resolve():
    data = methods_export.export((ROOT / "METHODS.md").read_text())
    assert validate.errors(data, "methods") == []
    assert [s["id"] for s in data["sections"]] == ["wl", "zg", "crest", "flood", "exposure", "validation", "limitations"]
    cited = {r for s in data["sections"] for r in s["refs"]}
    assert cited <= set(data["refs"]), cited - set(data["refs"])
    lim = next(s for s in data["sections"] if s["id"] == "limitations")
    assert len(lim["limitations"]) == 5


def test_grid_schema_rejects_wrong_crs():
    hdr = {"name": "dem", "width": 2, "height": 2, "origin_x": 0, "origin_y": 0, "cell_m": 10,
           "crs": "EPSG:4326", "dtype": "int16", "units": "cm", "nodata": -32768,
           "vertical_datum": "MSL_UHSLC161_1995-2014", "epoch": 2019.5, "source": "x", "status": "Nyata"}
    assert validate.errors(hdr, "grid")
    hdr["crs"] = "EPSG:32748"
    assert validate.errors(hdr, "grid") == []
