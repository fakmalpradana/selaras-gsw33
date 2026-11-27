// Demo presets ("Skenario demo 1-3"). They set ONLY fields that have sourced values (year, SSP, percentile,
// tide level, subsidence scenario "trend"). Never structure parameters, eta, or the placeholder user parameters.
import type { AppState } from '../state';

export type PresetPatch = Pick<AppState, 'year' | 'tide' | 'ssp' | 'percentile' | 'subsidence'>;
export interface DemoPreset { id: string; label: string; desc: string; patch: PresetPatch }

export const DEMO_PRESETS: DemoPreset[] = [
  { id: 'demo1', label: 'Skenario demo 1', desc: '2026, HAT, SSP2-4.5, P50, tren',
    patch: { year: 2026, tide: 'HAT', ssp: 'ssp245', percentile: 'p50', subsidence: 'trend' } },
  { id: 'demo2', label: 'Skenario demo 2', desc: '2050, MHHW, SSP2-4.5, P50, tren',
    patch: { year: 2050, tide: 'MHHW', ssp: 'ssp245', percentile: 'p50', subsidence: 'trend' } },
  { id: 'demo3', label: 'Skenario demo 3', desc: '2100, MHHW, SSP5-8.5, P83, tren',
    patch: { year: 2100, tide: 'MHHW', ssp: 'ssp585', percentile: 'p83', subsidence: 'trend' } },
];
