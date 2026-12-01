import { describe, expect, it } from 'vitest';
import { runFlood, type FloodGrid, type StructureInput } from '../../core/hydro';
import { emptyStructure, type StructureState } from '../../state';
import {
  buildStructureInputs, validateStructureUpload, gridToLonLat, isComplete, isFourConnected, lonLatToGrid, nextSegmentId, rasterizePolyline,
  segmentIndicator, structuresKey, toParams, toStructuresGeoJSON, type LonLat, type Segment,
} from './logic';
import type { GridRef } from '../../core/geo';
import { validate } from '../../core/contracts';

// Synthetic grids placed on real UTM 48S coordinates (same placement as dem.json); cell (c,r) centre via gridToLonLat.
const G = (W: number, H: number): GridRef => ({ originX: 709130, originY: 9328700, cellM: 10, width: W, height: H });
const cellCentre = (c: number, r: number, W: number, H: number): LonLat => gridToLonLat(c + 0.5, r + 0.5, G(W, H));

describe('lonLatToGrid', () => {
  it('maps corners and roundtrips', () => {
    const g = G(10, 20);
    const [c0, r0] = lonLatToGrid(gridToLonLat(0, 0, g), g);
    expect(c0).toBeCloseTo(0, 6); expect(r0).toBeCloseTo(0, 6);
    const [c1, r1] = lonLatToGrid(gridToLonLat(10, 20, g), g);
    expect(c1).toBeCloseTo(10, 6); expect(r1).toBeCloseTo(20, 6);
    const [c, r] = lonLatToGrid(gridToLonLat(3.25, 7.5, g), g);
    expect(c).toBeCloseTo(3.25, 6);
    expect(r).toBeCloseTo(7.5, 6);
  });
});

describe('rasterizePolyline', () => {
  const W = 40, H = 40;
  it('every consecutive pair of cells shares an edge (random polylines)', () => {
    let seed = 12345;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let k = 0; k < 200; k++) {
      const pts: LonLat[] = [];
      const n = 2 + Math.floor(rnd() * 4);
      for (let i = 0; i < n; i++) pts.push(gridToLonLat(rnd() * W, rnd() * H, G(W, H)));
      const path = rasterizePolyline(pts, G(W, H));
      expect(path.length).toBeGreaterThan(0);
      expect(isFourConnected(path, W)).toBe(true);
    }
  });
  it('pure diagonal gives staircase, not diagonal-only steps', () => {
    const path = rasterizePolyline([cellCentre(0, 0, W, H), cellCentre(9, 9, W, H)], G(W, H));
    expect(isFourConnected(path, W)).toBe(true);
    expect(path.length).toBeGreaterThanOrEqual(19); // 10 + 9 steps
  });
  it('line exactly on cell corners stays 4-connected', () => {
    const path = rasterizePolyline([gridToLonLat(0, 0, G(W, H)), gridToLonLat(8, 8, G(W, H))], G(W, H));
    expect(isFourConnected(path, W)).toBe(true);
  });
  it('skips out-of-grid cells and handles single points', () => {
    const path = rasterizePolyline([gridToLonLat(-5, 3.5, G(W, H)), gridToLonLat(2, 3.5, G(W, H))], G(W, H));
    expect(path.every((i) => i >= 0 && i < W * H)).toBe(true);
    expect(rasterizePolyline([cellCentre(2, 3, W, H)], G(W, H))).toEqual([3 * W + 2]);
  });
});

// ---- real runFlood on a tiny grid ----
const W = 12, H = 12;
function makeGrid(seaCells: (c: number, r: number) => boolean): FloodGrid {
  const dem = new Int16Array(W * H).fill(100); // 1.0 m everywhere on land
  const vel = new Int16Array(W * H);
  const sea = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) if (seaCells(c, r)) sea[r * W + c] = 1;
  return { width: W, height: H, dem, vel, sea };
}
const toInput = (id: string, cells: number[], crest0M: number): StructureInput => ({
  id, cells: Uint32Array.from(cells),
  params: { crest0M, settleMPerYr: 0, endYear: 2030 },
});
const wet = (grid: FloodGrid, s: StructureInput[], wl: number, eight = false, t = 2040) =>
  runFlood(grid, s, { t, wlM: wl, g: 0, eightNeighbour: eight }, 10).depth;
const behindWet = (d: Int16Array, rowFrom: number) => {
  let n = 0;
  for (let r = rowFrom; r < H; r++) for (let c = 0; c < W; c++) n += d[r * W + c] > 0 ? 1 : 0;
  return n;
};

describe('GSW acceptance (real runFlood)', () => {
  const grid = makeGrid((_c, r) => r === 0); // sea along the north edge
  const full = rasterizePolyline([cellCentre(0, 5, W, H), cellCentre(11, 5, W, H)], G(W, H));
  const left = rasterizePolyline([cellCentre(0, 5, W, H), cellCentre(5, 5, W, H)], G(W, H));
  const right = rasterizePolyline([cellCentre(7, 5, W, H), cellCentre(11, 5, W, H)], G(W, H));

  it('line with a gap: area behind still floods', () => {
    const s = [toInput('a', left, 3), toInput('b', right, 3)];
    expect(behindWet(wet(grid, s, 2), 6)).toBeGreaterThan(0);
  });
  it('closed line and F > 0: area behind is dry, in front is wet', () => {
    const s = [toInput('a', full, 3)];
    const d = wet(grid, s, 2);
    expect(behindWet(d, 6)).toBe(0);
    expect(d[2 * W + 3]).toBeGreaterThan(0);
  });
  it('closed line but F < 0 (overtopped): behind floods', () => {
    expect(behindWet(wet(grid, [toInput('a', full, 1.5)], 2), 6)).toBeGreaterThan(0);
  });
  it('closed line before completion year does not block', () => {
    expect(behindWet(wet(grid, [toInput('a', full, 3)], 2, false, 2029), 6)).toBeGreaterThan(0);
  });

  it('rasterised diagonal wall holds against 8-neighbour flow; diagonal-only chain leaks', () => {
    const g = makeGrid((c) => c === 0); // sea along west edge
    // Diagonal from top edge (col 2,row 0) to right edge (col 11,row 9); far side = upper right triangle.
    const diag = rasterizePolyline([cellCentre(2, 0, W, H), cellCentre(11, 9, W, H)], G(W, H));
    expect(isFourConnected(diag, W)).toBe(true);
    const d = wet(g, [toInput('d', diag, 3)], 2, true);
    expect(d[0 * W + 11]).toBe(0); // far corner dry
    expect(d[2 * W + 10]).toBe(0);
    // Contrast: diagonal-only cells (2,0),(3,1),...,(11,9) leak under 8-neighbour flow.
    const naive: number[] = [];
    for (let k = 0; k <= 9; k++) naive.push(k * W + 2 + k);
    const dn = wet(g, [toInput('n', naive, 3)], 2, true);
    expect(dn[0 * W + 11]).toBeGreaterThan(0);
  });
});

describe('structure params and keys', () => {
  const vel = new Int16Array(W * H).fill(-10); // -10 mm/yr
  const cells = Uint32Array.from([1, 2, 3]);
  const seg = (id: string): Segment => ({ id, kind: 'gsw33', segment: 1, status: 'Sintetis', coords: [[100, 0], [100.5, 0.5]], widthM: 10, drawn: true, cells });

  it('new structure is incomplete and produces no worker input (no invented defaults)', () => {
    const st = emptyStructure();
    expect(isComplete(st)).toBe(false);
    expect(toParams(st, cells, vel)).toBeNull();
    expect(buildStructureInputs([seg('gsw33-01')], { 'gsw33-01': st }, vel)).toEqual([]);
    expect(toParams({ ...st, crest0_m: 3 }, cells, vel)).toBeNull(); // end year still missing
  });
  it('complete structure: settlement default = mean v (METHODS §3), number overrides, raise needs dH and t_r', () => {
    const st: StructureState = { ...emptyStructure(), crest0_m: 3, end_year: 2035 };
    expect(toParams(st, cells, vel)).toEqual({ crest0M: 3, settleMPerYr: -0.01, endYear: 2035, raiseM: 0, raiseYear: undefined });
    expect(toParams({ ...st, settlement: -20 }, cells, vel)?.settleMPerYr).toBeCloseTo(-0.02);
    expect(toParams({ ...st, dH: 0.5 }, cells, vel)?.raiseM).toBe(0);
    expect(toParams({ ...st, dH: 0.5, t_r: 2060 }, cells, vel)).toMatchObject({ raiseM: 0.5, raiseYear: 2060 });
    expect(toParams({ ...st, active: false }, cells, vel)).toBeNull();
  });
  it('key changes when any parameter or cell set changes', () => {
    const mk = (crest: number, c = cells) => buildStructureInputs([{ ...seg('gsw33-01'), cells: c }],
      { 'gsw33-01': { ...emptyStructure(), crest0_m: crest, end_year: 2035 } }, vel);
    const k = structuresKey(mk(3));
    expect(structuresKey(mk(3))).toBe(k);
    expect(structuresKey(mk(3.1))).not.toBe(k);
    expect(structuresKey(mk(3, Uint32Array.from([1, 2, 4])))).not.toBe(k);
    expect(structuresKey([])).toBe('');
  });
});

describe('segmentIndicator', () => {
  it('finds minimum freeboard and first overtopping year', () => {
    // C = 3 - 0.05 (t-2030); WL = 1 + 0.02 (t-2026)
    const p = { crest0M: 3, settleMPerYr: -0.05, endYear: 2030 };
    const wl = (t: number) => 1 + 0.02 * (t - 2026);
    const r = segmentIndicator(p, wl);
    // F(t) = 3 - .05(t-2030) - 1 - .02(t-2026) = 2 - 0.07 (t-2030) - 0.08 -> <0 when t-2030 > 27.4 -> 2058
    expect(r.firstOvertopYear).toBe(2058);
    expect(r.minFreeboardYear).toBe(2100);
    expect(r.minFreeboardM).toBeCloseTo(3 - 0.05 * 70 - (1 + 0.02 * 74), 9);
  });
  it('null when never completed within range', () => {
    expect(segmentIndicator({ crest0M: 3, settleMPerYr: 0, endYear: 2200 }, () => 1))
      .toEqual({ minFreeboardM: null, minFreeboardYear: null, firstOvertopYear: null });
  });
});

describe('export / ids', () => {
  it('nextSegmentId skips used ids and matches contract pattern', () => {
    expect(nextSegmentId(['gsw33-01', 'gsw33-03']).id).toBe('gsw33-02');
    expect(nextSegmentId([]).segment).toBe(1);
  });
  it('GeoJSON of a complete drawn segment validates against structures.schema.json', () => {
    const cells = Uint32Array.from([1]);
    const seg: Segment = { id: 'gsw33-01', kind: 'gsw33', segment: 1, status: 'Sintetis', coords: [[106.9, -6.1], [106.95, -6.12]], widthM: 10, drawn: true, cells };
    const loaded: Segment = { ...seg, id: 'gsw33-02', drawn: false };
    const states = {
      'gsw33-01': { ...emptyStructure(), crest0_m: 3, start_year: 2030, end_year: 2035 },
      'gsw33-02': { ...emptyStructure() },
    };
    const gj = toStructuresGeoJSON([seg, loaded], states, 10);
    expect(gj.features).toHaveLength(1); // only drawn
    expect(gj.features[0].properties).toMatchObject({ status: 'Sintetis', drawn_in_app: true, settlement: 'local', width_m: 10 });
    expect(validate('structures', gj)).toEqual([]);
  });
  it('incomplete drawn segment exports nulls honestly (and fails validation until filled)', () => {
    const seg: Segment = { id: 'gsw33-01', kind: 'gsw33', segment: 1, status: 'Sintetis', coords: [[106.9, -6.1], [106.95, -6.12]], widthM: 10, drawn: true, cells: new Uint32Array(0) };
    const gj = toStructuresGeoJSON([seg], { 'gsw33-01': emptyStructure() }, 10);
    expect(gj.features[0].properties).toMatchObject({ crest0_m: null, start_year: null, end_year: null });
    expect(validate('structures', gj).length).toBeGreaterThan(0);
  });
});

describe('upload guards', () => {
  const B = { west: 0, east: 10, south: 0, north: 10 };
  const ft = (id: string, coords: unknown) => ({ properties: { id }, geometry: { coordinates: coords } });
  it('rasterizePolyline returns empty for non-finite input (never loops)', () => {
    expect(rasterizePolyline([[106.9, -6.1], [NaN, 5]], G(10, 10))).toEqual([]);
    expect(rasterizePolyline([[106.9, -6.1], [Infinity, 5]], G(10, 10))).toEqual([]);
    expect(rasterizePolyline([[106.9, -6.1], [106.9, -6.1]], G(NaN, 10))).toEqual([]);
  });
  it('accepts a valid file', () => {
    expect(validateStructureUpload({ features: [ft('gsw33-01', [[1, 1], [2, 2]])] }, B, [])).toBeNull();
  });
  it('rejects bad coordinates, short lines, out of AOI, duplicate ids', () => {
    expect(validateStructureUpload({ features: [ft('a', [[1, 1]])] }, B, [])).toMatch(/minimal 2 titik/);
    expect(validateStructureUpload({ features: [ft('a', [[1, 1], [null, 2]])] }, B, [])).toMatch(/terhingga/);
    expect(validateStructureUpload({ features: [ft('a', [[1, 1], [Infinity, 2]])] }, B, [])).toMatch(/terhingga/);
    expect(validateStructureUpload({ features: [ft('a', [[1, 1], [11, 2]])] }, B, [])).toMatch(/luar wilayah/);
    expect(validateStructureUpload({ features: [ft('a', [[1, 1], [2, 2]])] }, B, ['a'])).toMatch(/sudah dipakai/);
    expect(validateStructureUpload({ features: [ft('a', [[1, 1], [2, 2]]), ft('a', [[1, 1], [2, 2]])] }, B, [])).toMatch(/sudah dipakai/);
    expect(validateStructureUpload({ features: [] }, B, [])).toMatch(/tidak berisi/);
    expect(validateStructureUpload({ features: [ft('a', [[1, 1], [2, 2]])] }, B, [], (p) => p[0] < 1.5)).toMatch(/di luar batas AOI prototipe/);
    expect(validateStructureUpload({ features: [ft('a', [[1, 1], [2, 2]])] }, B, [], () => true)).toBeNull();
  });
});
