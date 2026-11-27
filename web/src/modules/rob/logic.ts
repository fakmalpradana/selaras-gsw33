// Pure logic for the Rob module: water-level composition, default tide, palette, indicators.
import { slrAt, waterLevel, type SlrSeries, type SubsidenceScenario as GScenario } from '../../core/projections';
import { NODATA } from '../../core/hydro';
import type { AppState, TideLevel } from '../../state';

export const TIDE_LEVELS: TideLevel[] = ['LAT', 'MLLW', 'MHWS', 'MHHW', 'HAT'];

/** METHODS §1: diurnal / mixed mainly diurnal -> MHHW; semidiurnal (incl. mainly semidiurnal) -> MHWS. */
export function defaultTideLevel(tideType: string): TideLevel {
  return tideType === 'diurnal' || tideType === 'mixed_mainly_diurnal' ? 'MHHW' : 'MHWS';
}

export interface SlrJson { years: number[]; ssp: Record<string, Record<string, number[]>> }

export function slrSeries(slr: SlrJson, ssp: string, pct: string): SlrSeries {
  return { years: slr.years, values: slr.ssp[ssp][pct] };
}

/** WL(t) = Z_tide + dSLR(t) + eta (METHODS §1). */
export function composeWL(levels: Record<string, number>, slr: SlrJson, s: Pick<AppState, 'tide' | 'ssp' | 'eta'>,
  pct: string, t: number): number {
  const z = levels[s.tide];
  if (typeof z !== 'number') throw new Error(`tide level ${s.tide} missing in tide.json`);
  return waterLevel(z, slrAt(slrSeries(slr, s.ssp, pct), t), s.eta);
}

/** t_d: dem.json epoch if present, else the user parameter (METHODS §2). */
export function effectiveTd(epoch: number | null | undefined, userTd: number): number {
  return typeof epoch === 'number' && Number.isFinite(epoch) ? epoch : userTd;
}

export function gScenario(s: Pick<AppState, 'subsidence' | 't_p' | 'tau' | 't_s'>): GScenario {
  switch (s.subsidence) {
    case 'trend': return { kind: 'trend' };
    case 'control': return { kind: 'control', tp: s.t_p, tau: s.tau };
    case 'stop': return { kind: 'stop', ts: s.t_s };
  }
}

/** Depth classes of METHODS §5 (m): <0.3, 0.3-1, >1. Colours are presentation only. */
export const DEPTH_CLASSES: { maxCm: number; rgba: [number, number, number, number]; label: string }[] = [
  { maxCm: 30, rgba: [120, 200, 255, 170], label: '< 0,3 m' },
  { maxCm: 100, rgba: [40, 120, 230, 190], label: '0,3 – 1 m' },
  { maxCm: Infinity, rgba: [20, 40, 160, 210], label: '> 1 m' },
];

/** Depth (cm) -> RGBA; 0 (dry) is fully transparent. */
export function depthColor(cm: number): [number, number, number, number] {
  if (cm <= 0) return [0, 0, 0, 0];
  // METHODS §5: <0,3 ; 0,3–1 (1 m inclusive) ; >1.
  if (cm < 30) return DEPTH_CLASSES[0].rgba;
  if (cm <= 100) return DEPTH_CLASSES[1].rgba;
  return DEPTH_CLASSES[2].rgba;
}

/** Fill an RGBA buffer (width*height*4) from a depth grid. Row 0 = north = image top. */
export function depthToRgba(depth: Int16Array, out: Uint8ClampedArray): void {
  for (let i = 0; i < depth.length; i++) {
    const c = depthColor(depth[i]);
    const o = i * 4;
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = c[3];
  }
}

export interface Indicators {
  /** Mean Z_g(t) (m) over land cells (sea==0, dem != nodata); v nodata -> 0 (METHODS §2). */
  meanZgM: number | null;
  landCells: number;
  /** Wet cells whose vel is nodata (subsidence unknown, METHODS §2 flag). */
  wetVelNodataCells: number;
}

export function computeIndicators(dem: Int16Array, vel: Int16Array, sea: Uint8Array, depth: Int16Array,
  g: number): Indicators {
  let sum = 0, n = 0, wn = 0;
  for (let i = 0; i < dem.length; i++) {
    if (sea[i] === 1 || dem[i] === NODATA) continue;
    const v = vel[i] === NODATA ? 0 : vel[i];
    sum += dem[i] + (v * g) / 10;
    n++;
    if (depth[i] > 0 && vel[i] === NODATA) wn++;
  }
  return { meanZgM: n ? sum / n / 100 : null, landCells: n, wetVelNodataCells: wn };
}

/** Chart years: t0 then every 5 years from 2030 to 2100. */
export function chartYears(): number[] {
  const ys = [2026];
  for (let y = 2030; y <= 2100; y += 5) ys.push(y);
  return ys;
}
