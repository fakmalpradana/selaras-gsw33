// Pure logic for the cross-section profile (T13). METHODS §2 (Z_g), §3 (crest), §1 (WL). No DOM, no Cesium.
import { NODATA, type StructureInput } from '../../core/hydro';
import { crestHeight, zgCm, type StructureParams } from '../../core/projections';

export interface ProfileSample {
  /** Flat grid index row*W+col. */
  idx: number;
  col: number;
  row: number;
  /** Distance along the line (m) to the first sample point that fell in this cell. */
  distM: number;
}

/** Fraction of a cell between sample points along the line: fine enough that no crossed cell is skipped. */
const STEP_CELLS = 0.25;

/**
 * Sample a straight line given in fractional grid coordinates (col,row): every crossed cell once, in order.
 * Cells outside the W x H grid are dropped. Distance = grid distance x cellM (grid is metric UTM).
 */
export function sampleLine(a: readonly [number, number], b: readonly [number, number], W: number, H: number, cellM: number): ProfileSample[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.ceil(len / STEP_CELLS));
  const out: ProfileSample[] = [];
  let lastIdx = -1;
  for (let k = 0; k <= n; k++) {
    const f = k / n;
    const col = Math.floor(a[0] + (b[0] - a[0]) * f);
    const row = Math.floor(a[1] + (b[1] - a[1]) * f);
    if (col < 0 || row < 0 || col >= W || row >= H) continue;
    const idx = row * W + col;
    if (idx === lastIdx) continue;
    lastIdx = idx;
    out.push({ idx, col, row, distM: len * f * cellM });
  }
  return out;
}

/** Structure cell -> params of every segment that has that cell (a cell may belong to several). */
export function structureCellMap(structures: readonly StructureInput[]): Map<number, StructureParams[]> {
  const m = new Map<number, StructureParams[]>();
  for (const s of structures) {
    for (let i = 0; i < s.cells.length; i++) {
      const c = s.cells[i];
      const l = m.get(c);
      if (l) l.push(s.params); else m.set(c, [s.params]);
    }
  }
  return m;
}

export interface ProfileGrid { dem: Int16Array; vel: Int16Array; sea: Uint8Array }

export interface ProfileSeries {
  x: number[];
  /** Z_g(x,t) (m) in the ORIGINAL datum = stored value minus offset; null = sea cell or DEM nodata (gap). METHODS §2: v nodata -> v = 0. */
  zg: (number | null)[];
  /** Z_g(x,t) (m) aligned to MSL Jakarta = value as stored in dem.bin (which already includes the offset). */
  zgAligned: (number | null)[];
  /** WL(t) (m), horizontal. */
  wl: number[];
  /** C_k(t) (m) at cells of a completed structure (t >= e_k); null elsewhere. */
  crest: (number | null)[];
  /** true where sea.bin = 1. */
  sea: boolean[];
  /** Number of samples with vel nodata (v = 0 used). */
  velNodata: number;
}

/**
 * Build the profile at year t. g = g(t) (years), wlM = WL(t). offsetM = DEM->MSL datum offset already applied inside dem.bin (0 when none is recorded).
 * Sea cells carry no ground value: seabed (BATNAS) is not available, and DEM values over sea are not bathymetry.
 */
export function buildProfile(
  samples: readonly ProfileSample[], grid: ProfileGrid, structCells: ReadonlyMap<number, StructureParams[]>,
  t: number, g: number, wlM: number, offsetM: number,
): ProfileSeries {
  const out: ProfileSeries = { x: [], zg: [], zgAligned: [], wl: [], crest: [], sea: [], velNodata: 0 };
  for (const s of samples) {
    const isSea = grid.sea[s.idx] === 1;
    const d = grid.dem[s.idx];
    const v = grid.vel[s.idx];
    let zg: number | null = null;
    if (!isSea && d !== NODATA) {
      if (v === NODATA) out.velNodata++;
      zg = zgCm(d, v === NODATA ? 0 : v, g) / 100;
    }
    let crest: number | null = null;
    const ps = structCells.get(s.idx);
    if (ps) for (const p of ps) {
      const c = crestHeight(p, t);
      if (c !== null && (crest === null || c > crest)) crest = c;
    }
    out.x.push(s.distM);
    out.zg.push(zg === null ? null : zg - offsetM);
    out.zgAligned.push(zg);
    out.wl.push(wlM);
    out.crest.push(crest);
    out.sea.push(isSea);
  }
  return out;
}

/**
 * Vertical offset DEM -> MSL Jakarta recorded in dem.json (the header has no numeric field; it is stated in `source`
 * as "Vertical offset to MSL Jakarta = <n> m"). null when not recorded: callers must not invent one.
 */
export function parseDatumOffset(source: string): number | null {
  const m = /Vertical offset to MSL Jakarta\s*=\s*(-?\d+(?:\.\d+)?)\s*m/i.exec(source);
  return m ? Number(m[1]) : null;
}
