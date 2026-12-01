"""Validate pipeline outputs in web/public/data/ against contracts/schemas/."""
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = ROOT / "contracts" / "schemas"
DATA = ROOT / "web" / "public" / "data"

# file name -> schema name
FILES = {
    "dem.json": "grid", "dem_source.json": "grid", "vel.json": "grid", "vel_sigma.json": "grid", "sea.json": "grid",
    "tide.json": "tide", "slr.json": "slr", "structures.geojson": "structures",
    "datasets.json": "datasets", "population.json": "population",
    "buildings_index.json": "buildings_index", "methods.json": "methods",
    "buildings_geom.json": None, "aoi_boundary.geojson": None,  # no frozen schema: checked by custom_errors()
}
DTYPE_BYTES = {"int16": 2, "uint8": 1}


def custom_errors(name: str, obj, data_dir: Path) -> list[str]:
    """Checks for outputs that have no schema in contracts/schemas/ (contracts are frozen)."""
    errs: list[str] = []
    if name == "buildings_geom.json":
        for k in ("count", "lon0", "lat0", "crs", "layout", "source", "status_footprint", "status_height", "tiles", "meta_layout"):
            if k not in obj:
                errs.append(f"missing key {k}")
        if errs:
            return errs
        n = obj["count"]
        if obj["crs"] != "EPSG:4326":
            errs.append("crs must be EPSG:4326")
        sizes = {"buildings_geom_idx.bin": 4 * (n + 1), "buildings_meta.bin": 4 * n, "buildings_geom.bin": 8 * obj.get("vertex_count", -1)}
        for f, want in sizes.items():
            p = data_dir / f
            if not p.exists():
                errs.append(f"{f} missing")
            elif p.stat().st_size != want:
                errs.append(f"{f}: {p.stat().st_size} bytes, expected {want}")
        idx = data_dir / "buildings_index.json"
        if idx.exists() and json.loads(idx.read_text())["count"] != n:
            errs.append("count differs from buildings_index.json")
    elif name == "aoi_boundary.geojson":
        feats = obj.get("features", [])
        if obj.get("type") != "FeatureCollection" or not feats:
            errs.append("not a non-empty FeatureCollection")
        for f in feats:
            if f["geometry"]["type"] not in ("Polygon", "MultiPolygon"):
                errs.append("geometry is not (Multi)Polygon")
            for k in ("name", "status", "rule"):
                if k not in f.get("properties", {}):
                    errs.append(f"missing property {k}")
    return errs


def errors(obj, schema_name: str) -> list[str]:
    schema = json.loads((SCHEMAS / f"{schema_name}.schema.json").read_text())
    return [f"{'/'.join(map(str, e.path)) or '<root>'}: {e.message}"
            for e in Draft202012Validator(schema).iter_errors(obj)]


def check_file(path: Path) -> list[str]:
    obj = json.loads(path.read_text())
    if FILES[path.name] is None:
        return custom_errors(path.name, obj, path.parent)
    errs = errors(obj, FILES[path.name])
    if FILES[path.name] == "grid" and not errs:
        bin_path = path.with_suffix(".bin")
        expected = obj["width"] * obj["height"] * DTYPE_BYTES[obj["dtype"]]
        if not bin_path.exists():
            errs.append(f"{bin_path.name} missing")
        elif bin_path.stat().st_size != expected:
            errs.append(f"{bin_path.name}: {bin_path.stat().st_size} bytes, expected {expected}")
    return errs


def main(data_dir: Path = DATA) -> int:
    bad = 0
    for name in FILES:
        p = data_dir / name
        if not p.exists():
            print(f"-  {name} (absent)")
            continue
        errs = check_file(p)
        bad += bool(errs)
        print(("OK " if not errs else "ERR ") + name)
        for e in errs:
            print("     " + e)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
