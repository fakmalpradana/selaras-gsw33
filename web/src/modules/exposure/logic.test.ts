import { lonLatToGrid } from '../../core/geo';
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import {
  buildingsPerKel, cellCentreLonLat, classifyBuildings, kelClassCounts, depthClassOf, exposedPopulation, parseBuildingsAttrs, parseBuildingsIndex, parsePacked, rowBytes,
} from './logic';

function packIndex(rows: { cell: number; share: number; kel: number }[]): ArrayBuffer {
  const buf = new ArrayBuffer(rows.length * 10);
  const dv = new DataView(buf);
  rows.forEach((r, i) => { dv.setUint32(i * 10, r.cell, true); dv.setFloat32(i * 10 + 4, r.share, true); dv.setUint16(i * 10 + 8, r.kel, true); });
  return buf;
}

describe('parse packed', () => {
  it('index rows round-trip (little-endian, 10 bytes/row)', () => {
    const b = parseBuildingsIndex(packIndex([{ cell: 5, share: 0.25, kel: 3 }, { cell: 4000000, share: 0.5, kel: 0 }]), 2);
    expect(Array.from(b.cell)).toEqual([5, 4000000]);
    expect(Array.from(b.popShare)).toEqual([0.25, 0.5]);
    expect(Array.from(b.kel)).toEqual([3, 0]);
  });
  it('rejects wrong size', () => {
    expect(() => parseBuildingsIndex(new ArrayBuffer(11), 1)).toThrow(/ukuran/);
  });
  it('attrs follow the header field list', () => {
    const fields = [{ name: 'z0_cm', dtype: 'int16' }, { name: 'v_mm', dtype: 'int16' }, { name: 'area_m2', dtype: 'float32' }, { name: 'height_dm', dtype: 'int16' }];
    expect(rowBytes(fields)).toBe(10);
    const buf = new ArrayBuffer(10);
    const dv = new DataView(buf);
    dv.setInt16(0, -120, true); dv.setInt16(2, -32768, true); dv.setFloat32(4, 80.5, true); dv.setInt16(8, -1, true);
    const a = parseBuildingsAttrs(buf, fields, 1);
    expect([a.z0Cm[0], a.vMm[0], a.areaM2[0], a.heightDm[0]]).toEqual([-120, -32768, 80.5, -1]);
    expect(Object.keys(parsePacked(buf, fields, 1))).toEqual(['z0_cm', 'v_mm', 'area_m2', 'height_dm']);
  });
});

describe('classify (METHODS §5)', () => {
  it('class boundaries: <0.3, 0.3-1, >1', () => {
    expect([depthClassOf(1), depthClassOf(29), depthClassOf(30), depthClassOf(100), depthClassOf(101)]).toEqual([0, 0, 1, 1, 2]);
  });
  it('counts wet buildings by class; dry (d=0) excluded; total = wetIdx length', () => {
    const depth = new Int16Array([0, 10, 150, 0, 0, 30]);
    const cell = new Uint32Array([0, 1, 1, 2, 3, 4, 5, 5]); // two buildings share cell 1, two share cell 5
    const r = classifyBuildings(cell, depth);
    expect(r.counts).toEqual({ lt03: 2, m03to1: 2, gt1: 1, total: 5 });
    expect(Array.from(r.wetIdx)).toEqual([1, 2, 3, 6, 7]);
    expect(r.counts.lt03 + r.counts.m03to1 + r.counts.gt1).toBe(r.wetIdx.length);
  });
  it('drawn-point count (wetIdx.length) equals counts.total on real data for 3 test years of depth patterns', () => {
    const idxPath = new URL('../../../public/data/buildings_index.bin', import.meta.url);
    if (!existsSync(idxPath)) return;
    const raw = readFileSync(idxPath);
    const b = parseBuildingsIndex(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), raw.byteLength / 10);
    const n = 1555 * 1113;
    for (const thr of [5, 20, 60]) { // synthetic depth rasters: wet where cell % 100 < thr, depth grows with cell
      const depth = new Int16Array(n);
      for (let i = 0; i < n; i++) depth[i] = i % 100 < thr ? 1 + (i % 250) : 0;
      const r = classifyBuildings(b.cell, depth);
      expect(r.wetIdx.length).toBe(r.counts.total);
      expect(b.cell.every((c) => c < n)).toBe(true);
    }
  });
});

describe('population (METHODS §5)', () => {
  it('sum of pop_share x pop x aoi_frac over wet buildings; kel 0 and unknown kel excluded', () => {
    const wetIdx = new Uint32Array([0, 1, 2, 3]);
    const share = new Float32Array([0.5, 0.25, 0.5, 0.9]);
    const kel = new Uint16Array([1, 1, 2, 0]);
    const pop = new Map([[1, 1000], [2, 400]]);
    const frac = new Map([[1, 0.5], [2, 1]]);
    // 0.5*1000*0.5 + 0.25*1000*0.5 + 0.5*400*1 + 0 = 250 + 125 + 200
    expect(exposedPopulation(wetIdx, share, kel, pop, frac)).toBeCloseTo(575, 6);
    expect(exposedPopulation(new Uint32Array(0), share, kel, pop, frac)).toBe(0);
  });
});

describe('cell -> lon/lat', () => {
  it('cell centre maps inside bounds and is the inverse of col/row', () => {
    const g = { originX: 709130, originY: 9328700, cellM: 10, width: 10, height: 10 };
    const [lon, lat] = cellCentreLonLat(2 * 10 + 3, g); // col 3, row 2
    const [col, row] = lonLatToGrid([lon, lat], g);
    expect(col).toBeCloseTo(3.5, 6);
    expect(row).toBeCloseTo(2.5, 6);
  });
});

describe('per-kelurahan counts', () => {
  it('splits wet buildings by kel and depth class; kel 0 kept; counts per kel', () => {
    const cell = Uint32Array.of(0, 1, 2, 3, 3);
    const kel = Uint16Array.of(1, 1, 2, 0, 2);
    const depth = Int16Array.of(10, 50, 0, 150);
    const r = classifyBuildings(cell, depth);
    const k = kelClassCounts(r.wetIdx, cell, kel, depth, 3);
    expect(Array.from(k)).toEqual([0, 0, 1, 1, 1, 0, 0, 0, 1]); // kel0: >1 m; kel1: <0.3 + 0.3-1; kel2: >1 m (cell 3)
    expect(k.reduce((a, b) => a + b, 0)).toBe(r.counts.total);
    expect(Array.from(buildingsPerKel(kel, 3))).toEqual([1, 2, 2]);
  });
});
