// Pure projection math. Implements METHODS.md §1-§3 exactly. No framework, no I/O.
// Units: heights in metres (MSL Jakarta UHSLC 161) unless a name ends in Cm.
// Time t in decimal years. DEM is int16 cm, velocity is int16 mm/yr.

// ---------- §1 Water level ----------

export interface SlrSeries {
  /** Ascending years, e.g. 2020..2100 step 10 (slr.json `years`). */
  years: readonly number[];
  /** ΔSLR in metres, same length as `years` (one percentile of one SSP). */
  values: readonly number[];
}

/**
 * ΔSLR_SSP(t), linear interpolation between tabulated years (METHODS §1).
 * Out-of-range behaviour (documented choice, METHODS.md is silent):
 *  - t < years[0] (2020): CLAMP to the first value (no extrapolation backwards).
 *  - t > last year (2100): CLAMP to the last value.
 * Clamping avoids inventing a pre-2020 / post-2100 trend that AR6 does not provide.
 */
export function slrAt(series: SlrSeries, t: number): number {
  const { years, values } = series;
  const n = years.length;
  if (n === 0 || values.length !== n) throw new Error('slrAt: empty or mismatched series');
  if (t <= years[0]) return values[0];
  if (t >= years[n - 1]) return values[n - 1];
  let i = 0;
  while (i < n - 2 && t >= years[i + 1]) i++;
  const f = (t - years[i]) / (years[i + 1] - years[i]);
  return values[i] + f * (values[i + 1] - values[i]);
}

/** WL(t) = Z_tide + ΔSLR_SSP(t) + η  (METHODS §1). All metres. */
export function waterLevel(zTideM: number, slrM: number, etaM: number): number {
  return zTideM + slrM + etaM;
}

// ---------- §2 Time-varying ground elevation ----------

export type SubsidenceScenario =
  | { kind: 'trend' }
  /** Groundwater control starting at tp (year), rate half-life tau (years). */
  | { kind: 'control'; tp: number; tau: number }
  /** Subsidence stops at ts (year). */
  | { kind: 'stop'; ts: number };

/**
 * g(t) in years of "effective subsidence time" (METHODS §2).
 *  trend:   g = t - td
 *  control: t <= tp: g = t - td (trend until control starts; METHODS gives the formula only for t > tp)
 *           t >  tp: g = (tp - td) + tau/ln2 * (1 - 2^(-(t-tp)/tau))
 *  stop:    g = min(t, ts) - td
 * `td` is the DTM acquisition epoch (dem.json `epoch`).
 */
export function gOfT(t: number, td: number, sc: SubsidenceScenario): number {
  // METHODS §2: t_p >= t_d and t_s >= t_d (inputs below t_d are clamped to t_d) so g(t_d) = 0.
  // t_d must be a finite year: dem.json epoch, or the user parameter when epoch is null.
  if (!Number.isFinite(td)) throw new Error('gOfT: t_d (DEM epoch) missing; set it as a user parameter');
  switch (sc.kind) {
    case 'trend':
      return t - td;
    case 'control': {
      if (!(sc.tau > 0)) throw new Error('gOfT: tau must be > 0');
      const tp = Math.max(sc.tp, td);
      if (t <= tp) return t - td;
      return tp - td + (sc.tau / Math.LN2) * (1 - Math.pow(2, -(t - tp) / sc.tau));
    }
    case 'stop':
      return Math.min(t, Math.max(sc.ts, td)) - td;
  }
}

/**
 * Z_g(x,t) = Z_g(x,t_d) + v(x) g(t), result in cm.
 * demCm: cm; velMmYr: mm/yr (negative = sinking); g: years.
 * Unit conversion: mm/yr * yr = mm; mm / 10 = cm.
 */
export function zgCm(demCm: number, velMmYr: number, g: number): number {
  return demCm + (velMmYr * g) / 10;
}

/** Same as zgCm but metres in, metres out: v in m/yr. */
export function zgM(demM: number, velMYr: number, g: number): number {
  return demM + velMYr * g;
}

/** σ_Z(t)^2 = σ_DTM^2 + g(t)^2 σ_v^2 ; returns σ_Z. Units: σ_DTM and σ_v must share the length unit (σ_v per yr). */
export function sigmaZ(sigmaDtm: number, g: number, sigmaV: number): number {
  return Math.sqrt(sigmaDtm * sigmaDtm + g * g * sigmaV * sigmaV);
}

// ---------- §3 Structures ----------

export interface StructureParams {
  /** C_k,0: crest height at completion (m). */
  crest0M: number;
  /** v_s,k: structure settlement rate (m/yr, negative = sinking). */
  settleMPerYr: number;
  /** e_k: completion year (end_year). */
  endYear: number;
  /** ΔH_k: optional raise (m). 0 = none. */
  raiseM?: number;
  /** t_r,k: year the raise takes effect. Ignored if raiseM is 0/undefined. */
  raiseYear?: number;
}

/**
 * C_k(t) = C_k,0 + v_s,k (t - e_k) + ΔH_k 1[t >= t_r,k], defined for t >= e_k.
 * Returns null before completion (structure does not block, METHODS §3).
 */
export function crestHeight(p: StructureParams, t: number): number | null {
  if (t < p.endYear) return null;
  const raise = p.raiseM && p.raiseYear !== undefined && t >= p.raiseYear ? p.raiseM : 0;
  return p.crest0M + p.settleMPerYr * (t - p.endYear) + raise;
}

/** F_k(t) = C_k(t) - WL(t). null before completion. Overtopped (still water) when F < 0. */
export function freeboard(p: StructureParams, t: number, wlM: number): number | null {
  const c = crestHeight(p, t);
  return c === null ? null : c - wlM;
}

/** Segment blocks water iff t >= e_k and C_k(t) >= WL(t) (METHODS §3-§4). */
export function structureBlocks(p: StructureParams, t: number, wlM: number): boolean {
  const c = crestHeight(p, t);
  return c !== null && c >= wlM;
}

/** Numeric `settlement` (mm/yr, contract) -> v_s,k in m/yr. */
export function settleMmToMPerYr(mmPerYr: number): number {
  return mmPerYr / 1000;
}

/**
 * Default v_s,k (METHODS §3): mean v(x) over the segment's cells, mm/yr -> m/yr.
 * Ignores cells whose vel is the int16 nodata (-32768). Returns 0 if no valid cell.
 */
export function defaultSettleMPerYr(cells: ArrayLike<number>, vel: Int16Array): number {
  let sum = 0;
  let k = 0;
  for (let i = 0; i < cells.length; i++) {
    const v = vel[cells[i]];
    if (v === -32768) continue;
    sum += v;
    k++;
  }
  return k === 0 ? 0 : sum / k / 1000;
}
