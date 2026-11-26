"""Build all assets into web/public/data/. Steps are added per ticket (T01-T06)."""
from pipeline import methods_export, validate

if __name__ == "__main__":
    methods_export.main()
    raise SystemExit(validate.main())
