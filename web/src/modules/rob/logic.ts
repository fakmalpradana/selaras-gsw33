// Pure logic for the Rob module: water-level composition, default tide, palette, indicators.
import { gOfT, slrAt, waterLevel, type SlrSeries, type SubsidenceScenario as GScenario } from '../../core/projections';
import { NODATA, type FloodParams } from '../../core/hydro';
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

export type Rgba = [number, number, number, number];
export type DepthPalette = [Rgba, Rgba, Rgba];

/** Depth classes of METHODS §5 (m): <0.3, 0.3-1, >1. Colours are presentation only (see paletteFromHex for the themed ramp). */
export const DEPTH_CLASSES: { maxCm: number; rgba: Rgba; label: string }[] = [
  { maxCm: 30, rgba: [156, 200, 232, 215], label: '< 0,3 m' },
  { maxCm: 100, rgba: [63, 136, 200, 215], label: '0,3 – 1 m' },
  { maxCm: Infinity, rgba: [23, 63, 120, 215], label: '> 1 m' },
];
/** Siang ramp (#9CC8E8 / #3F88C8 / #173F78); the live palette comes from the theme tokens. */
export const DEFAULT_PALETTE: DepthPalette = [DEPTH_CLASSES[0].rgba, DEPTH_CLASSES[1].rgba, DEPTH_CLASSES[2].rgba];

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Three class colours (hex, from the active theme's --d1..--d3 tokens) -> RGBA palette; unparsable hex falls back to the default. */
export function paletteFromHex(hex: readonly [string, string, string], alpha = 215): DepthPalette {
  const out = hex.map((h, i) => { const c = hexToRgb(h); return c ? [c[0], c[1], c[2], alpha] as Rgba : DEFAULT_PALETTE[i]; });
  return out as DepthPalette;
}

/** Depth (cm) -> RGBA; 0 (dry) is fully transparent. */
export function depthColor(cm: number, pal: DepthPalette = DEFAULT_PALETTE): Rgba {
  if (cm <= 0) return [0, 0, 0, 0];
  // METHODS §5: <0,3 ; 0,3–1 (1 m inclusive) ; >1.
  if (cm < 30) return pal[0];
  if (cm <= 100) return pal[1];
  return pal[2];
}

/** Fill an RGBA buffer (width*height*4) from a depth grid. Row 0 = north = image top. */
export function depthToRgba(depth: Int16Array, out: Uint8ClampedArray, pal: DepthPalette = DEFAULT_PALETTE): void {
  for (let i = 0; i < depth.length; i++) {
    const c = depthColor(depth[i], pal);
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

/** Flood-run parameters for (state, percentile, year): WL(t) from §1, g(t) from §2. Shared by the map layer and the analysis series. */
export function makeParamsFor(tide: { levels_m: Record<string, number> }, slr: SlrJson, demEpoch: number | null | undefined) {
  return (s: AppState, pct: string, t: number): FloodParams => ({
    t, wlM: composeWL(tide.levels_m, slr, s, pct, t),
    g: gOfT(t, effectiveTd(demEpoch, s.td), gScenario(s)), eightNeighbour: s.connectivity === 8,
  });
}
