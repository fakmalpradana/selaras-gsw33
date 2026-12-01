// Scenario analysis shared by Ringkasan / Data / papan duga: wet-area series (p17/p50/p83 by year), the no-GSW baseline
// curve, and reference-year runs with building exposure. Own flood workers; results cached by scenario key
// (year and percentile are NOT part of the key, so scrubbing the timeline never recomputes).
import type { Assets } from '../../core/loader';
import type { StructureInput } from '../../core/hydro';
import { store, type AppState } from '../../state';
import { buildStructureInputs, structuresKey } from '../gsw/logic';
import { registry } from '../gsw/registry';
import { exposedPopulation, kelClassCounts, type BuildingsData, type ClassCounts } from '../exposure/logic';
import { FloodClient, type FloodRun } from '../rob/client';
import { chartYears, makeParamsFor, type SlrJson } from '../rob/logic';

export const REF_YEARS = [2026, 2050, 2100] as const;
const PCTS = ['p17', 'p50', 'p83'] as const;

export interface RefYear {
  year: number;
  wlM: number;
  areaHa: number;
  /** null = no building data. */
  counts: ClassCounts | null;
  /** Per-kelurahan wet counts, layout kel*3 + class (see kelClassCounts); null = no building data. */
  kel: Uint32Array | null;
  /** Exposed population (dasymetric, METHODS §5); null = no population data. */
  popExposed: number | null;
}

export interface AnalysisState {
  /** false until assets are initialised (or when the modules cannot run). */
  available: boolean;
  busy: boolean;
  hasGsw: boolean;
  years: number[];
  p17: number[];
  p50: number[];
  p83: number[];
  /** Series of the active percentile (NaN = not computed yet). */
  active: number[];
  /** "Tanpa GSW" curve of the active percentile; null unless a gsw33 segment is active. */
  base: number[] | null;
  ref: Partial<Record<number, RefYear>>;
}

export interface RangeResult { p17: number; p50: number; p83: number }

const EMPTY: AnalysisState = { available: false, busy: false, hasGsw: false, years: [], p17: [], p50: [], p83: [], active: [], base: null, ref: {} };

export interface BuildingsCtx { data: BuildingsData; kelSlots: number; popByKel: Map<number, number>; fracByKel: Map<number, number>; havePop: boolean }

class Analysis {
  private state: AnalysisState = EMPTY;
  private listeners = new Set<(s: AnalysisState) => void>();
  private emitTimer: number | undefined;
  private runTimer: number | undefined;
  private seq = 0;
  private cache = new Map<string, number>();
  private refCache = new Map<string, RefYear>();
  private inited = false;
  private ctx: {
    paramsFor: ReturnType<typeof makeParamsFor>; vel: Int16Array; series: Slot; range: Slot; base: Slot;
    bctx: BuildingsCtx | null;
  } | null = null;

  get(): AnalysisState { return this.state; }
  subscribe(fn: (s: AnalysisState) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  init(assets: Assets, buildings: BuildingsData | null): void {
    if (this.inited) return;
    this.inited = true;
    const dem = assets.grids.dem, vel = assets.grids.vel, sea = assets.grids.sea;
    const tide = assets.tide as { levels_m: Record<string, number> } | undefined;
    const slr = assets.slr as SlrJson | undefined;
    if (!dem || !vel || !sea || !tide || !slr) { this.emitNow(); return; }
    const { width, height, cell_m } = dem.header;
    const grids = { dem: dem.data as Int16Array, vel: vel.data as Int16Array, sea: sea.data as Uint8Array, width, height };
    const mk = (): Slot => new Slot(new FloodClient(grids, cell_m));
    let bctx: BuildingsCtx | null = null;
    if (buildings && assets.buildings) {
      const kelSlots = Math.max(0, ...assets.buildings.kel.map((k) => k.kel_id)) + 1;
      bctx = {
        data: buildings, kelSlots,
        popByKel: new Map((assets.population ?? []).map((r) => [r.kel_id, r.pop])),
        fracByKel: new Map(assets.buildings.kel.map((k) => [k.kel_id, k.aoi_area_frac])),
        havePop: !!assets.population && assets.population.length > 0,
      };
    }
    this.ctx = { paramsFor: makeParamsFor(tide, slr, dem.header.epoch), vel: vel.data as Int16Array, series: mk(), range: mk(), base: mk(), bctx };
    if (bctx) { this.ctx.series.client.setBuildings(bctx.data.cell); }
    let prev = store.get();
    store.subscribe((s) => {
      const changed = this.scenKey(s) !== this.scenKey(prev) || s.percentile !== prev.percentile;
      prev = s;
      if (changed) this.schedule();
    });
    registry.subscribe(() => this.schedule());
    this.schedule(0);
  }

  // ---- keys ----
  private inputsAll(s: AppState): StructureInput[] { return buildStructureInputs(registry.all(), s.structures, this.ctx!.vel); }
  private inputsBase(s: AppState): StructureInput[] {
    return buildStructureInputs(registry.all().filter((x) => x.kind !== 'gsw33'), s.structures, this.ctx!.vel);
  }
  private scenKey(s: AppState, structKey = this.ctx ? structuresKey(this.inputsAll(s)) : ''): string {
    return [s.ssp, s.subsidence, s.t_p, s.tau, s.t_s, s.tide, s.eta, s.td, s.connectivity, structKey].join('|');
  }

  private schedule(delay = 250): void {
    window.clearTimeout(this.runTimer);
    this.runTimer = window.setTimeout(() => void this.run(), delay);
    this.emitSoon();
  }

  private emitSoon(): void {
    if (this.emitTimer !== undefined) return;
    this.emitTimer = window.setTimeout(() => { this.emitTimer = undefined; this.emitNow(); }, 120);
  }
  private emitNow(): void {
    this.state = this.snapshot();
    this.listeners.forEach((f) => f(this.state));
  }

  private snapshot(): AnalysisState {
    const c = this.ctx;
    if (!c) return { ...EMPTY };
    const s = store.get();
    const inputs = this.inputsAll(s);
    const key = this.scenKey(s, structuresKey(inputs));
    const years = chartYears();
    const col = (pct: string): number[] => years.map((y) => this.cache.get(`${key}|${pct}|${y}`) ?? NaN);
    const hasGsw = inputs.some((i) => registry.get(i.id)?.kind === 'gsw33');
    let base: number[] | null = null;
    if (hasGsw) {
      const bk = this.baseKey(s);
      base = years.map((y) => this.cache.get(`${bk}|${s.percentile}|${y}`) ?? NaN);
    }
    const ref: Partial<Record<number, RefYear>> = {};
    for (const y of REF_YEARS) { const r = this.refCache.get(`${key}|${s.percentile}|${y}`); if (r) ref[y] = r; }
    return { available: true, busy: this.busy, hasGsw, years, p17: col('p17'), p50: col('p50'), p83: col('p83'), active: col(s.percentile), base, ref };
  }
  private busy = false;
  private baseKey(s: AppState): string {
    return `${this.scenKey(s, structuresKey(this.inputsBase(s)))}|BASE`;
  }

  private async run(): Promise<void> {
    const c = this.ctx;
    if (!c) return;
    const my = ++this.seq;
    this.busy = true;
    const s = store.get();
    const inputs = this.inputsAll(s);
    const key = this.scenKey(s, structuresKey(inputs));
    c.series.sync(inputs);
    const years = chartYears();
    const stale = (): boolean => my !== this.seq;
    // 1) reference years (active percentile) with building exposure: the headline numbers
    for (const y of REF_YEARS) {
      const rk = `${key}|${s.percentile}|${y}`;
      if (this.refCache.has(rk)) continue;
      const p = c.paramsFor(s, s.percentile, y);
      const r = await c.series.client.run(p, !!c.bctx);
      if (stale()) return;
      this.cache.set(`${key}|${s.percentile}|${y}`, r.stats.wetAreaHa);
      this.refCache.set(rk, this.toRef(y, p.wlM, r));
      this.emitSoon();
    }
    // 2) area series: active percentile first, then the rest (p17/p83 for the band)
    const order = [s.percentile, ...PCTS.filter((p) => p !== s.percentile)];
    for (const pct of order) {
      for (const y of years) {
        const ck = `${key}|${pct}|${y}`;
        if (this.cache.has(ck)) continue;
        const r = await c.series.client.run(c.paramsFor(s, pct, y));
        if (stale()) return;
        this.cache.set(ck, r.stats.wetAreaHa);
      }
      this.emitSoon();
    }
    // 3) baseline "tanpa GSW" (existing dikes only) when a gsw33 segment exists
    if (inputs.some((i) => registry.get(i.id)?.kind === 'gsw33')) {
      const bIn = this.inputsBase(s);
      const bk = this.baseKey(s);
      c.base.sync(bIn);
      for (const y of years) {
        const ck = `${bk}|${s.percentile}|${y}`;
        if (this.cache.has(ck)) continue;
        const r = await c.base.client.run(c.paramsFor(s, s.percentile, y));
        if (stale()) return;
        this.cache.set(ck, r.stats.wetAreaHa);
      }
    }
    this.busy = false;
    this.emitNow();
  }

  private toRef(year: number, wlM: number, r: FloodRun): RefYear {
    const b = this.ctx!.bctx;
    if (!b || !r.buildings) return { year, wlM, areaHa: r.stats.wetAreaHa, counts: null, kel: null, popExposed: null };
    const kel = kelClassCounts(r.buildings.wetIdx, b.data.cell, b.data.kel, r.depth, b.kelSlots);
    const popExposed = b.havePop ? exposedPopulation(r.buildings.wetIdx, b.data.popShare, b.data.kel, b.popByKel, b.fracByKel) : null;
    return { year, wlM, areaHa: r.stats.wetAreaHa, counts: r.buildings.counts, kel, popExposed };
  }

  /** p17/p50/p83 wet area (ha) at any year for the active scenario (runs on demand between the 5-year series steps). */
  async range(year: number): Promise<RangeResult | null> {
    const c = this.ctx;
    if (!c) return null;
    const s = store.get();
    const inputs = this.inputsAll(s);
    const key = this.scenKey(s, structuresKey(inputs));
    c.range.sync(inputs);
    const out: Partial<RangeResult> = {};
    for (const pct of PCTS) {
      const ck = `${key}|${pct}|${year}`;
      let v = this.cache.get(ck);
      if (v === undefined) {
        const r = await c.range.client.run(c.paramsFor(s, pct, year));
        if (this.scenKey(store.get()) !== this.scenKey(s)) return null; // scenario changed meanwhile
        v = r.stats.wetAreaHa;
        this.cache.set(ck, v);
      }
      out[pct] = v;
    }
    return out as RangeResult;
  }
}

/** A flood worker plus the structure-set key it was last initialised with. */
class Slot {
  private key = '';
  constructor(public client: FloodClient) {}
  sync(inputs: StructureInput[]): void {
    const k = structuresKey(inputs);
    if (k === this.key) return;
    this.key = k;
    this.client.setStructures(inputs);
  }
}

export const analysis = new Analysis();
