import { describe, expect, it } from 'vitest';
import { composeWL, computeIndicators, defaultTideLevel, depthColor, depthToRgba, effectiveTd, gScenario, chartYears, hexToRgb, paletteFromHex } from './logic';
import { NODATA } from '../../core/hydro';

const slr = { years: [2020, 2030], ssp: { ssp245: { p50: [0.1, 0.2] } } };

describe('rob logic', () => {
  it('default tide per tide_type', () => {
    expect(defaultTideLevel('diurnal')).toBe('MHHW');
    expect(defaultTideLevel('mixed_mainly_diurnal')).toBe('MHHW');
    expect(defaultTideLevel('semidiurnal')).toBe('MHWS');
    expect(defaultTideLevel('mixed_mainly_semidiurnal')).toBe('MHWS');
  });
  it('WL = tide + slr + eta', () => {
    const wl = composeWL({ HAT: 0.7 }, slr, { tide: 'HAT', ssp: 'ssp245', eta: 0.2 }, 'p50', 2025);
    expect(wl).toBeCloseTo(0.7 + 0.15 + 0.2, 9);
    expect(() => composeWL({}, slr, { tide: 'HAT', ssp: 'ssp245', eta: 0 }, 'p50', 2025)).toThrow();
  });
  it('td uses epoch when present', () => {
    expect(effectiveTd(null, 2026)).toBe(2026);
    expect(effectiveTd(2019, 2026)).toBe(2019);
  });
  it('scenario mapping', () => {
    expect(gScenario({ subsidence: 'stop', t_p: 1, tau: 2, t_s: 3 })).toEqual({ kind: 'stop', ts: 3 });
  });
  it('palette: dry transparent, classes by METHODS 5', () => {
    expect(depthColor(0)[3]).toBe(0);
    expect(depthColor(29)).toEqual(depthColor(1));
    expect(depthColor(30)).not.toEqual(depthColor(29));
    expect(depthColor(100)).toEqual(depthColor(99));
    expect(depthColor(101)).not.toEqual(depthColor(100));
    const out = new Uint8ClampedArray(8);
    depthToRgba(Int16Array.of(0, 150), out);
    expect(out[3]).toBe(0);
    expect(out[7]).toBeGreaterThan(0);
  });
  it('themed palette from hex tokens', () => {
    expect(hexToRgb('#9CC8E8')).toEqual([156, 200, 232]);
    expect(hexToRgb('nope')).toBeNull();
    const pal = paletteFromHex(['#2E6BA6', '#4C9BE3', '#A9DBFF']);
    expect(depthColor(10, pal).slice(0, 3)).toEqual([46, 107, 166]);
    expect(depthColor(50, pal).slice(0, 3)).toEqual([76, 155, 227]);
    expect(depthColor(100, pal)).toEqual(depthColor(50, pal)); // 1 m belongs to the 0,3-1 class
    expect(depthColor(101, pal).slice(0, 3)).toEqual([169, 219, 255]);
    expect(paletteFromHex(['x', 'y', 'z'])[0][3]).toBe(215);
  });
  it('indicators', () => {
    const dem = Int16Array.of(100, 200, NODATA, 50);
    const vel = Int16Array.of(-10, NODATA, -10, 0);
    const sea = Uint8Array.of(0, 0, 0, 1);
    const depth = Int16Array.of(0, 5, 0, 0);
    const r = computeIndicators(dem, vel, sea, depth, 10);
    expect(r.landCells).toBe(2);
    expect(r.meanZgM).toBeCloseTo((90 + 200) / 2 / 100, 9);
    expect(r.wetVelNodataCells).toBe(1);
  });
  it('chart years', () => {
    const y = chartYears();
    expect(y[0]).toBe(2026); expect(y[1]).toBe(2030); expect(y[y.length - 1]).toBe(2100);
  });
});
