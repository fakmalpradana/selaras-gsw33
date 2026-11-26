import { describe, expect, it } from 'vitest';
import { crestHeight, defaultSettleMPerYr, settleMmToMPerYr, freeboard, gOfT, sigmaZ, slrAt, structureBlocks, waterLevel, zgCm } from './projections';

describe('g(t) scenarios (td = 2020)', () => {
  const td = 2020;
  it('trend: g = t - td', () => {
    // t=2050 -> 2050 - 2020 = 30
    expect(gOfT(2050, td, { kind: 'trend' })).toBe(30);
  });
  it('control: tp=2030, tau=10', () => {
    // t=2050: (tp-td) = 10; tau/ln2 = 10/0.693147 = 14.426950
    // 1 - 2^-(20/10) = 1 - 0.25 = 0.75 ; 14.426950*0.75 = 10.820213 ; g = 20.820213
    expect(gOfT(2050, td, { kind: 'control', tp: 2030, tau: 10 })).toBeCloseTo(20.820213, 5);
    // t=2040 (one half-life after tp): 10 + 14.426950*0.5 = 17.213475
    expect(gOfT(2040, td, { kind: 'control', tp: 2030, tau: 10 })).toBeCloseTo(17.213475, 5);
    // t <= tp follows the trend: t=2025 -> 5
    expect(gOfT(2025, td, { kind: 'control', tp: 2030, tau: 10 })).toBe(5);
    // continuity at tp: 10
    expect(gOfT(2030, td, { kind: 'control', tp: 2030, tau: 10 })).toBe(10);
  });
  it('stop: g = min(t, ts) - td', () => {
    // ts=2035: t=2050 -> 2035-2020 = 15 ; t=2030 -> 10
    expect(gOfT(2050, td, { kind: 'stop', ts: 2035 })).toBe(15);
    expect(gOfT(2030, td, { kind: 'stop', ts: 2035 })).toBe(10);
  });
});

describe('Z_g and units', () => {
  it('dem cm + vel mm/yr * g', () => {
    // dem 100 cm, v = -50 mm/yr = -5 cm/yr, g = 10 yr -> 100 - 50 = 50 cm
    expect(zgCm(100, -50, 10)).toBe(50);
  });
  it('sigma_Z', () => {
    // sqrt(3^2 + 10^2 * 0.4^2) = sqrt(9+16) = 5
    expect(sigmaZ(3, 10, 0.4)).toBeCloseTo(5, 12);
  });
});

describe('WL and SLR interpolation', () => {
  const s = { years: [2020, 2030, 2040], values: [0.1, 0.2, 0.5] };
  it('linear between decades', () => {
    expect(slrAt(s, 2026)).toBeCloseTo(0.16, 12); // 0.1 + 0.6*0.1
    expect(slrAt(s, 2035)).toBeCloseTo(0.35, 12); // 0.2 + 0.5*0.3
    expect(slrAt(s, 2030)).toBeCloseTo(0.2, 12);
  });
  it('clamps outside the table', () => {
    expect(slrAt(s, 2010)).toBe(0.1);
    expect(slrAt(s, 2100)).toBe(0.5);
  });
  it('WL sum', () => expect(waterLevel(1.2, 0.16, 0.3)).toBeCloseTo(1.66, 12));
});

describe('structures C_k(t)', () => {
  const p = { crest0M: 3, settleMPerYr: -0.05, endYear: 2030, raiseM: 0.5, raiseYear: 2045 };
  it('undefined before completion', () => {
    expect(crestHeight(p, 2029)).toBeNull();
    expect(structureBlocks(p, 2029, 0)).toBe(false);
  });
  it('settlement and raise', () => {
    // t=2040: 3 - 0.05*10 = 2.5 ; t=2050: 3 - 0.05*20 + 0.5 = 2.5
    expect(crestHeight(p, 2040)).toBeCloseTo(2.5, 12);
    expect(crestHeight(p, 2050)).toBeCloseTo(2.5, 12);
  });
  it('freeboard and blocking', () => {
    expect(freeboard(p, 2040, 2)).toBeCloseTo(0.5, 12);
    expect(structureBlocks(p, 2040, 2.5)).toBe(true); // C >= WL
    expect(structureBlocks(p, 2040, 2.6)).toBe(false);
  });
});

describe('clamping and g(td)', () => {
  it('g(td) = 0 for all scenarios, also when tp/ts < td', () => {
    expect(gOfT(2020, 2020, { kind: 'trend' })).toBe(0);
    expect(gOfT(2020, 2020, { kind: 'control', tp: 2010, tau: 10 })).toBe(0);
    expect(gOfT(2020, 2020, { kind: 'stop', ts: 2000 })).toBe(0);
    // ts < td clamped to td: g stays 0 afterwards
    expect(gOfT(2050, 2020, { kind: 'stop', ts: 2000 })).toBe(0);
    // tp < td clamped to td: t=2030, tau=10 -> 10/ln2*(1-0.5) = 7.213475
    expect(gOfT(2030, 2020, { kind: 'control', tp: 2000, tau: 10 })).toBeCloseTo(7.213475, 5);
  });
});

describe('settlement helpers', () => {
  it('mean vel over cells, mm/yr -> m/yr, ignoring nodata', () => {
    const vel = Int16Array.of(-40, -60, -32768, 0);
    // cells 0,1,2: mean(-40,-60) = -50 mm/yr = -0.05 m/yr
    expect(defaultSettleMPerYr([0, 1, 2], vel)).toBeCloseTo(-0.05, 12);
    expect(defaultSettleMPerYr([2], vel)).toBe(0);
    expect(settleMmToMPerYr(-30)).toBeCloseTo(-0.03, 12);
  });
});
