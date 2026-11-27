"""Build all assets into web/public/data/. Order matters: T04/T05 read dem.bin/sea.bin from T01, T05 reads vel.bin."""
from pipeline import datasets_registry, methods_export, t01_dem, t02_tide, t03_slr, t04_vel, t05_buildings, validate

if __name__ == "__main__":
    t01_dem.main()
    t02_tide.main()
    t03_slr.main()
    t04_vel.main()
    t05_buildings.main()
    methods_export.main()
    datasets_registry.main()
    raise SystemExit(validate.main())
