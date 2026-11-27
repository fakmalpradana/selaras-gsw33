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
}
DTYPE_BYTES = {"int16": 2, "uint8": 1}


def errors(obj, schema_name: str) -> list[str]:
    schema = json.loads((SCHEMAS / f"{schema_name}.schema.json").read_text())
    return [f"{'/'.join(map(str, e.path)) or '<root>'}: {e.message}"
            for e in Draft202012Validator(schema).iter_errors(obj)]


def check_file(path: Path) -> list[str]:
    obj = json.loads(path.read_text())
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
