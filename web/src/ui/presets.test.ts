import { describe, expect, it } from 'vitest';
import { DEMO_PRESETS } from './presets';
import { createStore, DEFAULT_STATE, YEAR_MAX, YEAR_MIN } from '../state';

describe('demo presets', () => {
  it('has three presets that touch only sourced scenario fields', () => {
    expect(DEMO_PRESETS).toHaveLength(3);
    for (const p of DEMO_PRESETS) {
      expect(Object.keys(p.patch).sort()).toEqual(['percentile', 'ssp', 'subsidence', 'tide', 'year']);
      expect(p.patch.year).toBeGreaterThanOrEqual(YEAR_MIN);
      expect(p.patch.year).toBeLessThanOrEqual(YEAR_MAX);
    }
  });
  it('matches the briefed scenarios and leaves structures/eta/placeholders alone', () => {
    const st = createStore({ ...DEFAULT_STATE, eta: 0.2, t_p: 1999, structures: { X: { active: true } as never } });
    st.set(DEMO_PRESETS[2].patch);
    expect(st.get()).toMatchObject({ year: 2100, tide: 'MHHW', ssp: 'ssp585', percentile: 'p83', subsidence: 'trend', eta: 0.2, t_p: 1999 });
    expect(Object.keys(st.get().structures)).toEqual(['X']);
    expect(DEMO_PRESETS[0].patch).toMatchObject({ year: 2026, tide: 'HAT', ssp: 'ssp245', percentile: 'p50' });
    expect(DEMO_PRESETS[1].patch).toMatchObject({ year: 2050, tide: 'MHHW', ssp: 'ssp245', percentile: 'p50' });
  });
});
