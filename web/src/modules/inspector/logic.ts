// Pure logic for the map inspector: what lives at one grid cell at year t (METHODS §2: Z_g = Z_g(t_d) + v g(t)).
import { NODATA } from '../../core/hydro';
import { zgCm } from '../../core/projections';
import { lonLatToGrid, type GridRef } from '../../core/geo';
import type { LonLat } from '../gsw/logic';

export interface CellGrids { dem: Int16Array; vel: Int16Array; sea: Uint8Array; demSource?: Uint8Array }

export interface CellReadout {
  inGrid: boolean;
  lon: number; lat: number;
  col: number; row: number; idx: number;
  /** true where sea.bin = 1 (no ground value). */
  sea: boolean;
  /** Z_g(x, t) in m (v nodata counted as 0, see velNodata); null for sea / DEM nodata / outside the grid. */
  zgM: number | null;
  /** Flood depth (cm) from the run for the same year; 0 = dry; null = no run available. */
  depthCm: number | null;
  /** v in mm/yr (negative = sinking); null = nodata. */
  velMmYr: number | null;
  velNodata: boolean;
  /** dem_source.bin code: 1 DTM, 0 none (code 2 = DEMNAS is no longer produced); null = layer not loaded. */
  demSource: 0 | 1 | 2 | null;
}

/** Cell under a lon/lat. `depth` is the depth raster of the run for the SAME year and g = g(t) of that run. */
export function readCell(p: LonLat, grid: GridRef, grids: CellGrids, g: number, depth: Int16Array | null): CellReadout {
  const W = grid.width, H = grid.height;
  const [fx, fy] = lonLatToGrid(p, grid);
  const col = Math.floor(fx), row = Math.floor(fy);
  const base: CellReadout = { inGrid: false, lon: p[0], lat: p[1], col, row, idx: -1, sea: false, zgM: null, depthCm: null, velMmYr: null, velNodata: false, demSource: null };
  if (!(col >= 0 && row >= 0 && col < W && row < H)) return base;
  const idx = row * W + col;
  const d = grids.dem[idx], v = grids.vel[idx];
  const sea = grids.sea[idx] === 1;
  const vNo = v === NODATA;
  const src = grids.demSource ? grids.demSource[idx] : null;
  return {
    ...base, inGrid: true, idx, sea,
    zgM: sea || d === NODATA ? null : zgCm(d, vNo ? 0 : v, g) / 100,
    depthCm: depth ? depth[idx] : null,
    velMmYr: vNo ? null : v, velNodata: vNo,
    demSource: src === 0 || src === 1 || src === 2 ? src : null,
  };
}

export function demSourceLabel(code: 0 | 1 | 2 | null): string {
  switch (code) {
    case 1: return 'DTM 1,5 m (DKI)';
    case 0: return 'tidak ada data';
    default: return 'tidak tercatat';
  }
}
