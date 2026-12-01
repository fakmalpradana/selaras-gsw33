// GSW answer: first year a segment is overtopped (F < 0, METHODS §3), from the same equations the map uses.
import type { StructureState } from '../../state';
import { NODATA } from '../../core/hydro';
import { crestHeight, freeboard, type StructureParams } from '../../core/projections';
import { segmentIndicator, toParams, wallPhase, type Segment, type SegIndicator } from '../gsw/logic';

export interface SegRow {
  id: string;
  kind: Segment['kind'];
  status: Segment['status'];
  /** null = incomplete (crest or completion year missing). */
  params: StructureParams | null;
  state: StructureState;
  ind: SegIndicator | null;
  /** F(t) at the queried reference year; null = not completed yet / incomplete. */
  f2050: number | null;
}

export interface GswAnswer {
  /** Active (complete) gsw33 segments. */
  activeCount: number;
  /** Earliest first-overtop year across active gsw33 segments for the active percentile; null = none overtopped by 2100. */
  firstYear: number | null;
  /** Same with the p83 (earlier) and p17 (later) water level; null = not overtopped by 2100 under that percentile. */
  p83Year: number | null;
  p17Year: number | null;
  /** Active gsw33 segments' crest / completion range, for the "dengan C₀ = ..." sentence. */
  crestMin: number | null; crestMax: number | null; endMin: number | null; endMax: number | null;
  /** Segment (id) that overtops first. */
  firstId: string | null;
}

export type WlFor = (pct: string) => (t: number) => number;

export function segmentRows(segs: readonly Segment[], states: Record<string, StructureState>, vel: Int16Array, wl: (t: number) => number, refYear = 2050): SegRow[] {
  return segs.filter((s) => states[s.id]).map((s) => {
    const st = states[s.id];
    const params = toParams(st, s.cells, vel);
    const f = params ? freeboard(params, refYear, wl(refYear)) : null;
    return { id: s.id, kind: s.kind, status: s.status, params, state: st, ind: params ? segmentIndicator(params, wl) : null, f2050: f };
  });
}

export function computeAnswer(segs: readonly Segment[], states: Record<string, StructureState>, vel: Int16Array, wlFor: WlFor, pct: string): GswAnswer {
  const act = segs.filter((s) => s.kind === 'gsw33' && states[s.id]).map((s) => ({ s, p: toParams(states[s.id], s.cells, vel) }))
    .filter((x): x is { s: Segment; p: StructureParams } => x.p !== null);
  const firstOf = (pc: string): { year: number | null; id: string | null } => {
    const wl = wlFor(pc);
    let year: number | null = null, id: string | null = null;
    for (const a of act) {
      const y = segmentIndicator(a.p, wl).firstOvertopYear;
      if (y !== null && (year === null || y < year)) { year = y; id = a.s.id; }
    }
    return { year, id };
  };
  const main = firstOf(pct);
  const crests = act.map((a) => a.p.crest0M), ends = act.map((a) => a.p.endYear);
  return {
    activeCount: act.length, firstYear: main.year, firstId: main.id,
    p83Year: act.length ? firstOf('p83').year : null, p17Year: act.length ? firstOf('p17').year : null,
    crestMin: crests.length ? Math.min(...crests) : null, crestMax: crests.length ? Math.max(...crests) : null,
    endMin: ends.length ? Math.min(...ends) : null, endMax: ends.length ? Math.max(...ends) : null,
  };
}

/** true when any complete segment's crest is below WL at year t (the wall turns "overtopped" on the map). */
export function anyOvertopped(segs: readonly Segment[], states: Record<string, StructureState>, vel: Int16Array, t: number, wlM: number): boolean {
  for (const s of segs) {
    const st = states[s.id];
    if (!st) continue;
    const p = toParams(st, s.cells, vel);
    if (p && wallPhase(st, p, t, wlM) === 'overtopped') return true;
  }
  return false;
}

export { crestHeight, NODATA };
