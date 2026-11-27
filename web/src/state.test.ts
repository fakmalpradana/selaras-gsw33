import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore, clampYear, store, setYear, setStructure, seedStructures, addStructure, removeStructure, emptyStructure, DEFAULT_STATE } from './state';

describe('store', () => {
  it('notifies subscribers on change only', () => {
    const s = createStore({ a: 1, b: 2 });
    const fn = vi.fn();
    const off = s.subscribe(fn);
    s.set({ a: 1 });
    expect(fn).not.toHaveBeenCalled();
    s.set({ a: 5 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][0]).toEqual({ a: 5, b: 2 });
    expect(fn.mock.calls[0][1]).toEqual({ a: 1, b: 2 });
    off();
    s.set({ a: 6 });
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('supports functional patch', () => {
    const s = createStore({ n: 1 });
    s.set((x) => ({ n: x.n + 1 }));
    expect(s.get().n).toBe(2);
  });
});

describe('app state', () => {
  beforeEach(() => store.set({ ...DEFAULT_STATE }));
  it('has contract defaults', () => {
    expect(DEFAULT_STATE.year).toBe(2026);
    expect(DEFAULT_STATE.eta).toBe(0);
    expect(DEFAULT_STATE.connectivity).toBe(4);
    expect(DEFAULT_STATE.compare).toBe(false);
  });
  it('clamps years to 2026..2100', () => {
    expect(clampYear(1990)).toBe(2026);
    expect(clampYear(2200)).toBe(2100);
    expect(clampYear(2050.4)).toBe(2050);
  });
  it('setYear updates store', () => {
    setYear(2077);
    expect(store.get().year).toBe(2077);
    setYear(5000);
    expect(store.get().year).toBe(2100);
  });
  it('seeds and patches structures', () => {
    seedStructures([{ properties: { id: 'gsw33-01', crest0_m: null, start_year: 2030, end_year: 2040, settlement: 'local' } }]);
    expect(store.get().structures['gsw33-01'].active).toBe(true);
    setStructure('gsw33-01', { crest0_m: 4, dH: 0.5, t_r: 2070 });
    expect(store.get().structures['gsw33-01']).toMatchObject({ crest0_m: 4, dH: 0.5, t_r: 2070, start_year: 2030 });
  });
  it('adds an empty structure with nulls (no invented defaults), clears to null, removes', () => {
    addStructure('gsw33-09');
    expect(store.get().structures['gsw33-09']).toEqual(emptyStructure());
    expect(emptyStructure()).toMatchObject({ crest0_m: null, end_year: null, start_year: null, dH: null, t_r: null, settlement: 'local' });
    setStructure('gsw33-09', { crest0_m: 3 });
    setStructure('gsw33-09', { crest0_m: null });
    expect(store.get().structures['gsw33-09'].crest0_m).toBeNull();
    removeStructure('gsw33-09');
    expect(store.get().structures['gsw33-09']).toBeUndefined();
  });
});
