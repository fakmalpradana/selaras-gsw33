import aoi from '../../../contracts/aoi.geojson?raw';
import { buildWarp, gridLonLatBounds, type GridRef, type Warp } from './geo';

const fc = JSON.parse(aoi);
const g0 = fc.features[0].properties.grid_epsg32748 as { origin_x: number; origin_y: number; cell_m: number; width: number; height: number };

/**
 * The grid in use (EPSG:32748 placement from dem.json). Starts as the contract grid and is replaced once by `setGrid` when
 * the delivered dem.json loads (it may be cropped). Mutated in place so every importer sees the update.
 */
export const GRID: GridRef = { originX: g0.origin_x, originY: g0.origin_y, cellM: g0.cell_m, width: g0.width, height: g0.height };

/** lon/lat bounding box of the four grid corners (derived from GRID; the rotated grid is slightly larger than a lon/lat box). */
export const AOI = { west: 0, east: 0, south: 0, north: 0 };

function refreshBounds(): void { Object.assign(AOI, gridLonLatBounds(GRID)); }
refreshBounds();

/** Adopt the grid placement of a dem.json header. */
export function setGrid(h: { origin_x: number; origin_y: number; cell_m: number; width: number; height: number }): void {
  Object.assign(GRID, { originX: h.origin_x, originY: h.origin_y, cellM: h.cell_m, width: h.width, height: h.height });
  refreshBounds();
}

let warp: { key: string; w: Warp } | null = null;
/** Lookup table that warps the UTM grid onto the lon/lat globe (built once per grid, shared by every draped raster). */
export function gridWarp(): Warp {
  const key = JSON.stringify(GRID);
  if (!warp || warp.key !== key) warp = { key, w: buildWarp(GRID) };
  return warp.w;
}
