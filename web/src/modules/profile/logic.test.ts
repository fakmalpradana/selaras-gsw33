import { describe, expect, it } from 'vitest';
import { buildProfile, parseDatumOffset, sampleLine, structureCellMap } from './logic';
import { NODATA } from '../../core/hydro';

describe('sampleLine', () => {
  it('horizontal line visits each cell once, in order, with metric distance', () => {
    const s = sampleLine([0.5, 2.5], [4.5, 2.5], 10, 10, 10);
    expect(s.map((x) => x.idx)).toEqual([20, 21, 22, 23, 24]);
    expect(s[0].distM).toBe(0);
    expect(s[4].distM).toBeCloseTo(35, 9);
  });
  it('diagonal line crosses cells without gaps; outside-grid cells dropped', () => {
    const s = sampleLine([-2, -2], [5.5, 5.5], 4, 4, 10);
    expect(s.every((x) => x.col >= 0 && x.col < 4 && x.row >= 0 && x.row < 4)).toBe(true);
    for (let i = 1; i < s.length; i++) expect(Math.abs(s[i].col - s[i - 1].col) + Math.abs(s[i].row - s[i - 1].row)).toBeLessThanOrEqual(2);
  });
});

describe('buildProfile (METHODS §2, §3)', () => {
  // 1 row x 5 cols: sea, land, land(nodata), land(v nodata), structure cell
  const dem = new Int16Array([-300, 100, NODATA, 200, 150]);
  const vel = new Int16Array([0, -50, 0, NODATA, -50]);
  const sea = new Uint8Array([1, 0, 0, 0, 0]);
  const samples = sampleLine([0.5, 0.5], [4.5, 0.5], 5, 1, 10);
  const sc = structureCellMap([{ id: 's', cells: new Uint32Array([4]), params: { crest0M: 3, settleMPerYr: -0.01, endYear: 2030 } }]);
  it('Z_g = dem + v g; sea and nodata are gaps; v nodata uses v = 0; crest only on structure cells after completion', () => {
    const p = buildProfile(samples, { dem, vel, sea }, sc, 2040, 10, 1.2, 0);
    expect(p.zg[0]).toBeNull();
    expect(p.zg[1]).toBeCloseTo(1.0 + (-0.05 * 10), 9); // 1.00 m - 0.5 m
    expect(p.zg[2]).toBeNull();
    expect(p.zg[3]).toBeCloseTo(2.0, 9);
    expect(p.velNodata).toBe(1);
    expect(p.sea).toEqual([true, false, false, false, false]);
    expect(p.crest).toEqual([null, null, null, null, 3 - 0.01 * 10]);
    expect(p.wl.every((w) => w === 1.2)).toBe(true);
    expect(buildProfile(samples, { dem, vel, sea }, sc, 2029, 3, 1.2, 0).crest[4]).toBeNull(); // before e_k
  });
  it('dem.bin already includes the offset: aligned = stored, original = stored - offset', () => {
    const a = buildProfile(samples, { dem, vel, sea }, sc, 2040, 10, 1, 0);
    expect(a.zgAligned).toEqual(a.zg);
    const b = buildProfile(samples, { dem, vel, sea }, sc, 2040, 10, 1, 0.5);
    expect(b.zgAligned[3]).toBeCloseTo(2.0, 9);
    expect(b.zg[3]).toBeCloseTo(1.5, 9);
    expect(b.zgAligned[0]).toBeNull();
  });
});

describe('parseDatumOffset', () => {
  it('reads the recorded offset; null when absent (never invented)', () => {
    expect(parseDatumOffset('... Vertical offset to MSL Jakarta = 0.0 m (parameter, applied to both sources) - no tie point')).toBe(0);
    expect(parseDatumOffset('Vertical offset to MSL Jakarta = -0.35 m')).toBe(-0.35);
    expect(parseDatumOffset('nothing here')).toBeNull();
  });
});
