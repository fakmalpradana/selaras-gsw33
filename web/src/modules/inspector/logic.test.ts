import { describe, expect, it } from 'vitest';
import { NODATA } from '../../core/hydro';
import { demSourceLabel, readCell } from './logic';

const B = { west: 0, east: 4, south: 0, north: 2 }; // 4 x 2 grid: 1 degree per cell
const grids = {
  dem: Int16Array.of(100, 200, NODATA, 50, 10, 20, 30, 40),
  vel: Int16Array.of(-10, NODATA, -10, 0, 0, 0, 0, 0),
  sea: Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1),
  demSource: Uint8Array.of(1, 2, 0, 1, 1, 1, 1, 1),
};

describe('readCell', () => {
  it('Z_g(t) = dem + v g / 10 (cm), depth and sources from the same cell', () => {
    const depth = Int16Array.of(0, 7, 0, 0, 0, 0, 0, 0);
    const r = readCell([0.5, 1.5], B, 4, 2, grids, 10, depth); // col 0, row 0
    expect(r.inGrid).toBe(true);
    expect(r.idx).toBe(0);
    expect(r.zgM).toBeCloseTo((100 + (-10 * 10) / 10) / 100, 9);
    expect(r.velMmYr).toBe(-10);
    expect(r.demSource).toBe(1);
    expect(r.depthCm).toBe(0);
    const w = readCell([1.5, 1.5], B, 4, 2, grids, 10, depth); // col 1, v nodata -> counted as 0
    expect(w.velNodata).toBe(true);
    expect(w.velMmYr).toBeNull();
    expect(w.zgM).toBeCloseTo(2, 9);
    expect(w.depthCm).toBe(7);
    expect(w.demSource).toBe(2);
  });
  it('sea, DEM nodata and outside the grid give no ground value', () => {
    expect(readCell([3.5, 0.5], B, 4, 2, grids, 0, null).zgM).toBeNull();
    expect(readCell([3.5, 0.5], B, 4, 2, grids, 0, null).sea).toBe(true);
    expect(readCell([2.5, 1.5], B, 4, 2, grids, 0, null).zgM).toBeNull();
    expect(readCell([9, 9], B, 4, 2, grids, 0, null).inGrid).toBe(false);
    expect(readCell([0.5, 0.5], B, 4, 2, { ...grids, demSource: undefined }, 0, null).demSource).toBeNull();
  });
  it('labels', () => {
    expect(demSourceLabel(2)).toBe('DEMNAS');
    expect(demSourceLabel(null)).toBe('tidak tercatat');
  });
});
