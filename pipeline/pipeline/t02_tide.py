"""T02: tidal harmonic analysis of UHSLC station 161 (Jakarta) -> web/public/data/tide.json.

Definitions follow METHODS.md section 1. Levels are metres relative to MSL (period stated in output).
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
import utide
import xarray as xr

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "pipeline" / "raw" / "tide" / "h161a.nc"
OUT = ROOT / "web" / "public" / "data" / "tide.json"

MISSING_MM = -32767
MSL_WINDOW = ("1995-01-01", "2014-12-31")  # AR6 baseline period
PRED_START, PRED_END = "2000-01-01", "2018-12-31 23:00"  # 19 full years
# Formzahl classes: METHODS.md §1 [pugh1987].
FORMZAHL_BREAKS = [(0.25, "semidiurnal"), (1.5, "mixed_mainly_semidiurnal"), (3.0, "mixed_mainly_diurnal")]


def tide_type(f: float) -> str:
    for upper, name in FORMZAHL_BREAKS:
        if f < upper:
            return name
    return "diurnal"


def load() -> tuple[pd.Series, float, str]:
    ds = xr.open_dataset(RAW)
    lat = float(ds["lat"].values[0])
    datum = ds["reference_datum"].values[0]
    datum = datum.decode() if isinstance(datum, bytes) else str(datum)
    s = pd.Series(ds["sea_level"].values[0].astype("float64"), index=pd.DatetimeIndex(ds["time"].values))
    s[s == MISSING_MM] = np.nan
    return s / 1000.0, lat, datum


def build() -> dict:
    s, lat, datum = load()
    valid = s.dropna()
    print(f"record range: {s.index[0]} .. {s.index[-1]}  total hours: {len(s)}  valid hours: {len(valid)}")
    print(f"station lat: {lat}  reference_datum: {datum}")

    msl_obs = valid[MSL_WINDOW[0]:MSL_WINDOW[1]]
    msl_years = (int(msl_obs.index[0].year), int(msl_obs.index[-1].year))
    msl = float(msl_obs.mean())
    print(f"MSL window used: {msl_obs.index[0]} .. {msl_obs.index[-1]}, {len(msl_obs)} valid hours, MSL={msl:.4f} m (station zero)")

    t = (valid.index - pd.Timestamp("1970-01-01")) / pd.Timedelta(days=1)
    coef = utide.solve(
        t.values + 719529.0, valid.values, lat=lat, epoch="matlab", constit="auto", method="ols",
        conf_int="linear", trend=False, nodal=True, verbose=False,
    )
    amp = dict(zip(coef["name"], coef["A"]))
    pha = dict(zip(coef["name"], coef["g"]))
    f = (amp["K1"] + amp["O1"]) / (amp["M2"] + amp["S2"])

    # Predict 19 yr (zero-mean tide + coef mean), then re-reference to MSL of the observed window.
    pt = pd.date_range(PRED_START, PRED_END, freq="h")
    tp = (pt - pd.Timestamp("1970-01-01")) / pd.Timedelta(days=1) + 719529.0
    pred = np.asarray(utide.reconstruct(tp.values, coef, epoch="matlab", verbose=False)["h"])
    pred = pd.Series(pred - msl, index=pt)  # reconstruct includes the harmonic mean
    daily_max = pred.groupby(pred.index.floor("D")).max()
    daily_min = pred.groupby(pred.index.floor("D")).min()
    levels = {
        "LAT": float(pred.min()), "HAT": float(pred.max()),
        "MHHW": float(daily_max.mean()), "MLLW": float(daily_min.mean()),
        "MHWS": float(amp["M2"] + amp["S2"]),
    }
    levels = {k: round(v, 3) for k, v in levels.items()}
    mean_shift = float(coef["mean"] if np.isscalar(coef["mean"]) else coef["mean"]) - msl
    print(f"harmonic mean (full record) = {float(coef['mean']):.4f}; minus MSL window = {mean_shift:+.4f} m")

    constituents = {n: {"amp_m": round(float(amp[n]), 4), "phase_deg": round(float(pha[n]), 2)}
                    for n in coef["name"] if amp[n] >= 0.001 or n in ("K1", "O1", "M2", "S2")}
    method = (
        "utide.solve (OLS, automatic constituents, nodal corrections, trend off) on all valid UHSLC RQ hourly values "
        f"of station 161, lat {lat:.4f}; raw record in station-zero datum ({datum}); all levels_m are relative to MSL below. "
        f"MSL = mean of observed hours within 1995-2014 that exist in the record ({msl_years[0]}-{msl_years[1]}, "
        f"{len(msl_obs)} h); record ends 2004 so the 20-yr baseline is only partly covered. "
        "msl_offset_to_ar6_baseline_m = 0.0 means UNKNOWN (not derivable from this record; no value assumed). "
        "levels_m relative to that MSL from a 19-yr prediction (2000-2018): HAT/LAT = max/min of prediction; "
        "MHHW/MLLW = mean of daily highest/lowest predicted hourly value; "
        "MHWS = M2 + S2 amplitudes above MSL (Pugh 1987 definition). "
        "Formzahl F = (K1+O1)/(M2+S2); classes: F<0.25 semidiurnal, <1.5 mixed mainly semidiurnal, "
        "<3.0 mixed mainly diurnal, else diurnal [pugh1987]."
    )
    return {
        "station": "UHSLC 161 Jakarta",
        "record": [str(valid.index[0].date()), str(valid.index[-1].date())],
        "msl_period": [str(msl_years[0]), str(msl_years[1])],
        "msl_offset_to_ar6_baseline_m": 0.0,
        "formzahl": round(float(f), 3),
        "tide_type": tide_type(f),
        "levels_m": levels,
        "constituents": constituents,
        "method": method,
        "status": "Nyata",
    }


def main() -> None:
    out = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({k: out[k] for k in ("record", "msl_period", "formzahl", "tide_type", "levels_m")}, indent=1))


if __name__ == "__main__":
    main()
