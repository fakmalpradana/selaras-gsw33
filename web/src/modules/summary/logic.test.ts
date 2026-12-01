import { describe, expect, it } from 'vitest';
import { NODATA } from '../../core/hydro';
import { areaChartSvg, combineStatus, csvCell, drivers, headline, landVelStats, niceScale, nfInt, nfSigned, topKel } from './logic';

describe('formats', () => {
  it('Indonesian separators and true minus', () => {
    expect(nfInt(5402.5)).toMatch(/^5\.40[23]$/);
    expect(nfSigned(-0.74)).toBe('−0,74');
    expect(nfSigned(0.92)).toBe('+0,92');
  });
  it('worst status wins', () => {
    expect(combineStatus(['Nyata', 'Nyata'])).toBe('Nyata');
    expect(combineStatus(['Nyata', 'Indikatif'])).toBe('Indikatif');
    expect(combineStatus(['Indikatif', undefined, 'Sintetis'])).toBe('Sintetis');
    expect(combineStatus([])).toBeNull();
  });
});

describe('landVelStats', () => {
  it('median and min over land cells with valid v only', () => {
    const vel = Int16Array.of(-10, -20, -30, NODATA, -100, 5);
    const sea = Uint8Array.of(0, 0, 0, 0, 1, 0);
    const r = landVelStats(vel, sea);
    expect(r.n).toBe(4);
    expect(r.minMmYr).toBe(-30);
    expect(r.medianMmYr).toBe(-20); // lower median of [-30,-20,-10,5]
    expect(landVelStats(Int16Array.of(NODATA), Uint8Array.of(0)).medianMmYr).toBeNull();
  });
});

describe('drivers', () => {
  it('rise = slr + eta (tide separate); WL = tide + rise; subsidence = median v x g', () => {
    const d = drivers(0.324, 0.59, 0, -10, 74);
    expect(d.riseM).toBeCloseTo(0.59, 9);
    expect(d.wlM).toBeCloseTo(0.914, 9);
    expect(d.subsidenceM).toBeCloseTo(-0.74, 9);
    expect(d.fracSlr + d.fracEta).toBeCloseTo(1, 9);
    expect(d.fracSub).toBe(1);
    expect(d.fracRise).toBeCloseTo(0.59 / 0.74, 9);
    expect(d.ratio).toBeCloseTo(0.74 / 0.59, 9);
  });
  it('bar scale is the larger of the two', () => {
    const d = drivers(0.3, 0.6, 0.1, -5, 74);
    expect(Math.max(d.fracRise, d.fracSub)).toBe(1);
    expect(drivers(0.3, 0.6, 0, null, 74).subsidenceM).toBeNull();
    expect(drivers(0.3, 0, 0, -5, 74).ratio).toBeNull();
  });
});

describe('headline / topKel / niceScale', () => {
  it('builds the sentence from live numbers; pending state when missing', () => {
    expect(headline({ area2026: 1110, area2100: 5403, hasGsw: false })).toBe('Tanpa GSW, genangan rob meluas dari 1.110 ha pada 2026 menjadi 5.403 ha pada 2100.');
    expect(headline({ area2026: null, area2100: 1, hasGsw: false })).toContain('Menghitung');
    expect(headline({ area2026: 1, area2100: 2, hasGsw: true, base2100: 9 })).toContain('tanpa GSW: 9 ha');
  });
  it('ranks kelurahan by wet buildings, names incl. kel 0', () => {
    const counts = Uint32Array.of(1, 1, 0, /*kel1*/ 5, 0, 5, /*kel2*/ 0, 0, 0, /*kel3*/ 20, 0, 0);
    const r = topKel(counts, new Map([[0, 'Bekasi, sisi Tarumajaya'], [1, 'A'], [3, 'C']]), 2);
    expect(r.map((x) => x.kel)).toEqual([3, 1]);
    expect(r[1].gt1).toBe(5);
    expect(topKel(counts, new Map(), 9).find((x) => x.kel === 0)?.wet).toBe(2);
    expect(topKel(null, new Map())).toEqual([]);
  });
  it('nice axis', () => {
    expect(niceScale(6657).top).toBeGreaterThanOrEqual(6657);
    expect(niceScale(6657).ticks.length).toBeLessThanOrEqual(7);
    expect(niceScale(0).top).toBe(1);
    expect(niceScale(950).ticks[0]).toBe(0);
  });
});

describe('areaChartSvg', () => {
  const years = [2026, 2050, 2100];
  it('draws band, line, marker; adds base + overtop only when given', () => {
    const svg = areaChartSvg({ years, p17: [1, 2, 3], p83: [2, 4, 6], active: [1.5, 3, 4.5], base: null, selectedYear: 2050, overtopYear: null, percentileLabel: 'p50' });
    expect(svg).toContain('Tahun dipilih: 2050');
    expect(svg).toContain('var(--band)');
    expect(svg).not.toContain('terlimpas');
    expect(svg).not.toContain('stroke-dasharray="6 4"');
    const w = areaChartSvg({ years, p17: [1, 2, 3], p83: [2, 4, 6], active: [1.5, 3, 4.5], base: [2, 5, 9], selectedYear: 2050, overtopYear: 2060, percentileLabel: 'p50' });
    expect(w).toContain('Ruas GSW terlimpas 2060');
    expect(w).toContain('stroke-dasharray="6 4"');
  });
  it('tolerates not-yet-computed values (NaN)', () => {
    const svg = areaChartSvg({ years, p17: [NaN, NaN, NaN], p83: [NaN, NaN, NaN], active: [NaN, NaN, NaN], base: null, selectedYear: 2026, overtopYear: null, percentileLabel: 'p50' });
    expect(svg).toContain('sedang dihitung');
  });
});

describe('csv', () => {
  it('quotes commas and quotes', () => {
    expect(csvCell('Bekasi, sisi Tarumajaya')).toBe('"Bekasi, sisi Tarumajaya"');
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(12)).toBe('12');
  });
});
