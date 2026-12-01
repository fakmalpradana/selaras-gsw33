import { describe, expect, it } from 'vitest';
import { buildKelRows, filterBuildings, filterKelRows, kelTotals, sortRows, titleCase, virtualWindow, KEL0_NAME } from './logic';

const meta = [
  { kel_id: 1, name: 'Gambir', kecamatan: 'GAMBIR', kota: 'X', aoi_area_frac: 0 },
  { kel_id: 2, name: 'Koja', kecamatan: 'KOJA', kota: 'X', aoi_area_frac: 1 },
  { kel_id: 3, name: 'Marunda', kecamatan: 'CILINCING', kota: 'X', aoi_area_frac: 0.5 },
];
const perKel = Uint32Array.of(4, 0, 10, 6);
// kel*3 + class
const r2050 = Uint32Array.of(1, 0, 0, 0, 0, 0, 2, 1, 0, 0, 1, 0);
const r2100 = Uint32Array.of(2, 1, 1, 0, 0, 0, 3, 4, 3, 1, 1, 1);

describe('buildKelRows', () => {
  const rows = buildKelRows(meta, perKel, r2050, r2100, new Map([[2, 1000]]));
  it('includes only kelurahan with buildings, plus kel 0 named and without AOI share', () => {
    expect(rows.map((r) => r.name)).toEqual([KEL0_NAME, 'Koja', 'Marunda']);
    expect(rows[0].frac).toBeNull();
    expect(rows[0].kec).toBe('luar DKI');
    expect(rows[1].kec).toBe('Koja');
  });
  it('sums classes; deep = >1 m class; pop = pop x aoi fraction else null', () => {
    expect(rows[0].w2100).toBe(4);
    expect(rows[1].w2050).toBe(3);
    expect(rows[1].deep2100).toBe(3);
    expect(rows[1].pop).toBe(1000);
    expect(rows[2].pop).toBeNull();
    expect(buildKelRows(meta, perKel, null, null, new Map())[1].w2100).toBeNull();
  });
  it('sort keeps nulls last; filter by name and kecamatan; totals', () => {
    expect(sortRows(rows, 'w2100', 'desc').map((r) => r.kel)).toEqual([2, 0, 3]);
    expect(sortRows(rows, 'pop', 'desc').map((r) => r.kel)).toEqual([2, 0, 3]);
    expect(sortRows(rows, 'pop', 'asc').map((r) => r.kel)).toEqual([2, 0, 3]);
    expect(sortRows(rows, 'name', 'asc')[0].name).toBe(KEL0_NAME);
    expect(filterKelRows(rows, 'marun', '').map((r) => r.kel)).toEqual([3]);
    expect(filterKelRows(rows, '', 'Koja').map((r) => r.kel)).toEqual([2]);
    const t = kelTotals(rows);
    expect(t.n).toBe(20);
    expect(t.w2100).toBe(4 + 10 + 3);
    expect(t.pop).toBe(1000);
  });
  it('titleCase', () => { expect(titleCase('TANJUNG PRIOK')).toBe('Tanjung Priok'); });
});

describe('filterBuildings / window', () => {
  const cell = Uint32Array.of(0, 1, 2, 3, 3);
  const kel = Uint16Array.of(1, 1, 2, 2, 3);
  const depth = Int16Array.of(10, 50, 0, 150);
  it('depth class and kelurahan', () => {
    expect(Array.from(filterBuildings(cell, kel, depth, 'all', -1))).toEqual([0, 1, 2, 3, 4]);
    expect(Array.from(filterBuildings(cell, kel, depth, 'c0', -1))).toEqual([0]);
    expect(Array.from(filterBuildings(cell, kel, depth, 'c1', -1))).toEqual([1]);
    expect(Array.from(filterBuildings(cell, kel, depth, 'c2', -1))).toEqual([3, 4]);
    expect(Array.from(filterBuildings(cell, kel, depth, 'dry', -1))).toEqual([2]);
    expect(Array.from(filterBuildings(cell, kel, depth, 'wet', -1))).toEqual([0, 1, 3, 4]);
    expect(Array.from(filterBuildings(cell, kel, depth, 'c2', 3))).toEqual([4]);
    expect(Array.from(filterBuildings(cell, kel, null, 'c2', 2))).toEqual([2, 3]);
  });
  it('windowing', () => {
    expect(virtualWindow(0, 100, 10, 1000, 2)).toEqual({ start: 0, end: 12 });
    expect(virtualWindow(500, 100, 10, 1000, 2)).toEqual({ start: 48, end: 62 });
    expect(virtualWindow(9990, 100, 10, 1000, 2)).toEqual({ start: 997, end: 1000 });
    expect(virtualWindow(0, 100, 10, 3, 2)).toEqual({ start: 0, end: 3 });
  });
});
