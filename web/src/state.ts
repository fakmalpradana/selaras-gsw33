// Single app state store: tiny hand-written signal/subscribe store (no dependencies).

export type Ssp = 'ssp126' | 'ssp245' | 'ssp585';
export type Percentile = 'p17' | 'p50' | 'p83';
export type SubsidenceScenario = 'trend' | 'control' | 'stop';
export type TideLevel = 'LAT' | 'MLLW' | 'MHWS' | 'MHHW' | 'HAT';
export type Connectivity = 4 | 8;

export const YEAR_MIN = 2026;
export const YEAR_MAX = 2100;

export interface StructureState {
  active: boolean;
  crest0_m: number | null; // null = user must supply (contract: crest0_m null)
  start_year: number | null; // null = not entered (cleared field is stored as null, never 0)
  end_year: number | null; // e_k; null = not entered -> segment inactive
  /** 'local' or null = default of METHODS §3 (mean InSAR v over the segment cells); number = mm/yr. */
  settlement: 'local' | number | null;
  dH: number | null; // raising height (m); null = none
  t_r: number | null; // raising year; null = no raising scheduled
}

export interface AppState {
  year: number;
  ssp: Ssp;
  percentile: Percentile;
  subsidence: SubsidenceScenario;
  // PLACEHOLDER user parameters (not scientific facts); UI labels them "parameter pengguna".
  t_p: number;
  tau: number;
  t_s: number;
  tide: TideLevel;
  eta: number; // m, user-supplied extra water level, default 0
  /** t_d (METHODS §2): DEM epoch used only when dem.json epoch is null. Default t0 = 2026, Sintetis. */
  td: number;
  structures: Record<string, StructureState>;
  connectivity: Connectivity;
  compare: boolean;
}

export const DEFAULT_STATE: AppState = {
  year: YEAR_MIN,
  ssp: 'ssp245',
  percentile: 'p50',
  subsidence: 'trend',
  t_p: 2030,
  tau: 10,
  t_s: 2050,
  tide: 'MHHW', // overwritten at load from tide.json tide_type (METHODS §1)
  eta: 0,
  td: YEAR_MIN,
  structures: {},
  connectivity: 4,
  compare: false,
};

export type Listener<T> = (state: T, prev: T) => void;

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((s: T) => Partial<T>)): void;
  subscribe(fn: Listener<T>): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<Listener<T>>();
  return {
    get: () => state,
    set(patch) {
      const p = typeof patch === 'function' ? patch(state) : patch;
      const keys = Object.keys(p) as (keyof T)[];
      if (keys.every((k) => Object.is(state[k], p[k]))) return;
      const prev = state;
      state = { ...state, ...p };
      listeners.forEach((fn) => fn(state, prev));
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function clampYear(y: number): number {
  return Math.min(YEAR_MAX, Math.max(YEAR_MIN, Math.round(y)));
}

export const store = createStore<AppState>({ ...DEFAULT_STATE });

export function setYear(y: number): void {
  store.set({ year: clampYear(y) });
}

export function setStructure(id: string, patch: Partial<StructureState>): void {
  store.set((s) => ({ structures: { ...s.structures, [id]: { ...s.structures[id], ...patch } } }));
}

/** New structure with nothing invented: every number without a source is null (segment stays inactive). */
export function emptyStructure(): StructureState {
  return { active: true, crest0_m: null, start_year: null, end_year: null, settlement: 'local', dH: null, t_r: null };
}

export function addStructure(id: string, st: StructureState = emptyStructure()): void {
  store.set((s) => ({ structures: { ...s.structures, [id]: st } }));
}

export function removeStructure(id: string): void {
  store.set((s) => {
    const { [id]: _drop, ...rest } = s.structures;
    return { structures: rest };
  });
}

/** Minimal shape of a structures.geojson feature needed to seed state. */
export interface StructureFeatureLike {
  properties: {
    id: string;
    crest0_m: number | null;
    start_year: number;
    end_year: number;
    settlement: 'local' | number;
  };
}

/** Seed structure state from structures.geojson defaults (dH=0, no raising scheduled). */
export function seedStructures(features: StructureFeatureLike[]): void {
  const map: Record<string, StructureState> = {};
  for (const f of features) {
    const p = f.properties;
    map[p.id] = {
      active: true,
      crest0_m: p.crest0_m,
      start_year: p.start_year,
      end_year: p.end_year,
      settlement: p.settlement,
      dH: 0,
      t_r: null,
    };
  }
  store.set({ structures: map });
}
