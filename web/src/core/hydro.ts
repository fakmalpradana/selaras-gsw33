// Connected bathtub flood fill. Implements METHODS.md §4. Pure, no recursion.
import { structureBlocks, zgCm, type StructureParams } from './projections';

export const NODATA = -32768;

export interface FloodGrid {
  width: number;
  height: number;
  /** Z_g(x, t_d), cm, row-major from north; NODATA = not floodable. */
  dem: Int16Array;
  /** Vertical velocity, mm/yr (negative = sinking). */
  vel: Int16Array;
  /** 1 = open sea (flood fill seed), 0 = other. */
  sea: Uint8Array;
}

export interface StructureInput {
  id: string;
  /** Flat grid indices (row*width+col) of the cells that belong to this segment. */
  cells: Uint32Array;
  params: StructureParams;
}

export interface FloodParams {
  /** Year t. */
  t: number;
  /** WL(t) in metres. */
  wlM: number;
  /** g(t) in years (from projections.gOfT). */
  g: number;
  /** false (default) = 4-neighbour; true = 8-neighbour. */
  eightNeighbour?: boolean;
}

export interface FloodStats {
  wetCells: number;
  wetAreaHa: number;
  ms: number;
}

export interface FloodResult {
  /** Depth in cm, d = WL - Z_g (METHODS §4). 0 = dry. Wet cells have depth >= 1 (rounding floor). */
  depth: Int16Array;
  stats: FloodStats;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * wet(x,t) <=> Z_g(x,t) < WL(t) AND connected to sea through wet unblocked cells.
 * Seeds: unblocked sea cells on the grid edge. BFS spreads through sea cells and wet land cells.
 * Sea cells are never reported as flooded (depth 0). Sea cells not reached (closed lagoon) stay dry.
 * Structure cells are blocked when t >= e_k and C_k(t) >= WL(t); otherwise they behave
 * like ordinary terrain (their own dem/vel decide). Blocked cells are never wet.
 */
export function runFlood(grid: FloodGrid, structures: readonly StructureInput[], p: FloodParams, cellM: number): FloodResult {
  const t0 = now();
  const { width: W, height: H, dem, vel, sea } = grid;
  const n = W * H;
  const depth = new Int16Array(n);
  const wlCm = p.wlM * 100;

  const blocked = new Uint8Array(n);
  for (const s of structures) {
    if (structureBlocks(s.params, p.t, p.wlM)) for (let i = 0; i < s.cells.length; i++) blocked[s.cells[i]] = 1;
  }

  // visited: 1 = already decided (sea, wet, or dry). Decision per cell is intrinsic, so each is tested once.
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  // Seeds: sea cells on the AOI grid edge only; a blocked structure cell is never a seed (METHODS §4).
  const seed = (i: number): void => {
    if (sea[i] === 1 && visited[i] === 0 && blocked[i] === 0) {
      visited[i] = 1;
      queue[qt++] = i;
    }
  };
  for (let x = 0; x < W; x++) {
    seed(x);
    seed((H - 1) * W + x);
  }
  for (let y = 0; y < H; y++) {
    seed(y * W);
    seed(y * W + W - 1);
  }

  const eight = p.eightNeighbour === true;
  let wet = 0;

  const tryCell = (j: number): void => {
    visited[j] = 1;
    if (blocked[j] === 1) return; // never a path, even over a sea cell
    if (sea[j] === 1) {
      queue[qt++] = j; // open sea reached: spreads, not counted as wet
      return;
    }
    const d = dem[j];
    if (d === NODATA) return;
    const v = vel[j];
    const z = zgCm(d, v === NODATA ? 0 : v, p.g); // METHODS §2: v nodata -> v = 0 (unknown, flagged in UI)
    if (z >= wlCm) return;
    const dd = Math.round(wlCm - z);
    depth[j] = dd < 1 ? 1 : dd > 32767 ? 32767 : dd;
    wet++;
    queue[qt++] = j;
  };

  while (qh < qt) {
    const i = queue[qh++];
    const x = i % W;
    const y = (i - x) / W;
    const hasL = x > 0;
    const hasR = x < W - 1;
    if (y > 0) {
      const j = i - W;
      if (visited[j] === 0) tryCell(j);
      if (eight) {
        if (hasL && visited[j - 1] === 0) tryCell(j - 1);
        if (hasR && visited[j + 1] === 0) tryCell(j + 1);
      }
    }
    if (y < H - 1) {
      const j = i + W;
      if (visited[j] === 0) tryCell(j);
      if (eight) {
        if (hasL && visited[j - 1] === 0) tryCell(j - 1);
        if (hasR && visited[j + 1] === 0) tryCell(j + 1);
      }
    }
    if (hasL && visited[i - 1] === 0) tryCell(i - 1);
    if (hasR && visited[i + 1] === 0) tryCell(i + 1);
  }

  const ha = (wet * cellM * cellM) / 10000;
  return { depth, stats: { wetCells: wet, wetAreaHa: ha, ms: now() - t0 } };
}
