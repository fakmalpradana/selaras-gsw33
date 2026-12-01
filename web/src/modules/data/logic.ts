// Pure logic for the Data view: kelurahan table rows, sort / filter / totals, building filter, list windowing.
import { depthClassOf } from '../exposure/logic';

export const KEL0_NAME = 'Di luar poligon kelurahan DKI';
export const KEL0_KEC = 'luar DKI';

export interface KelMeta { kel_id: number; name: string; kecamatan: string; kota: string; aoi_area_frac: number }

export interface KelTableRow {
  kel: number;
  name: string;
  kec: string;
  /** Share of the kelurahan area inside the AOI (0..1); null = not recorded (kel 0 has no boundary). */
  frac: number | null;
  /** Buildings inside the AOI. */
  n: number;
  /** Wet buildings at 2050 / 2100 and >1 m at 2100; null = not computed yet. */
  w2050: number | null;
  w2100: number | null;
  deep2100: number | null;
  /** Population inside the AOI (pop x aoi_area_frac); null = no population data. */
  pop: number | null;
}

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
}

const sumWet = (c: Uint32Array | null, k: number): number | null => (c && k * 3 + 2 < c.length ? c[k * 3] + c[k * 3 + 1] + c[k * 3 + 2] : c ? 0 : null);

/** One row per kelurahan that has buildings in the AOI, plus kel 0 (outside known DKI kelurahan). */
export function buildKelRows(meta: readonly KelMeta[], perKel: Uint32Array, ref2050: Uint32Array | null, ref2100: Uint32Array | null,
  popByKel: ReadonlyMap<number, number>): KelTableRow[] {
  const rows: KelTableRow[] = [];
  const mk = (kel: number, name: string, kec: string, frac: number | null): void => {
    const n = kel < perKel.length ? perKel[kel] : 0;
    if (!n) return;
    const p = popByKel.get(kel);
    rows.push({
      kel, name, kec, frac, n, w2050: sumWet(ref2050, kel), w2100: sumWet(ref2100, kel),
      deep2100: ref2100 && kel * 3 + 2 < ref2100.length ? ref2100[kel * 3 + 2] : ref2100 ? 0 : null,
      pop: p === undefined || frac === null ? null : p * frac,
    });
  };
  mk(0, KEL0_NAME, KEL0_KEC, null);
  for (const m of meta) mk(m.kel_id, m.name, titleCase(m.kecamatan), m.aoi_area_frac);
  return rows;
}

export type KelSortKey = 'name' | 'kec' | 'frac' | 'n' | 'w2050' | 'w2100' | 'deep2100' | 'pop';
export type SortDir = 'asc' | 'desc';

/** Stable sort; null values always last, whatever the direction. Strings compare with the Indonesian collator. */
export function sortRows<T>(rows: readonly T[], key: keyof T, dir: SortDir): T[] {
  const mul = dir === 'asc' ? 1 : -1;
  return rows.map((r, i) => ({ r, i })).sort((a, b) => {
    const x = a.r[key] as unknown, y = b.r[key] as unknown;
    const xn = x === null || x === undefined, yn = y === null || y === undefined;
    if (xn || yn) return xn && yn ? a.i - b.i : xn ? 1 : -1;
    const c = typeof x === 'string' ? (x as string).localeCompare(y as string, 'id') : (x as number) - (y as number);
    return c !== 0 ? c * mul : a.i - b.i;
  }).map((o) => o.r);
}

export function filterKelRows(rows: readonly KelTableRow[], query: string, kec: string): KelTableRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => (!q || r.name.toLowerCase().includes(q)) && (kec === '' || r.kec === kec));
}

export interface KelTotals { n: number; w2050: number | null; w2100: number | null; deep2100: number | null; pop: number | null }
export function kelTotals(rows: readonly KelTableRow[]): KelTotals {
  const add = (get: (r: KelTableRow) => number | null): number | null => {
    let s = 0, any = false;
    for (const r of rows) { const v = get(r); if (v !== null) { s += v; any = true; } }
    return any ? s : null;
  };
  return { n: rows.reduce((a, r) => a + r.n, 0), w2050: add((r) => r.w2050), w2100: add((r) => r.w2100), deep2100: add((r) => r.deep2100), pop: add((r) => r.pop) };
}

/** 'wet' = affected, any class (d > 0). */
export type DepthFilter = 'all' | 'wet' | 'dry' | 'c0' | 'c1' | 'c2';
/** Indices of buildings matching a depth-class filter (at the depth raster of the shown year) and a kelurahan (-1 = all). */
export function filterBuildings(cell: Uint32Array, kel: Uint16Array, depth: Int16Array | null, cls: DepthFilter, kelId: number): Uint32Array {
  const out = new Uint32Array(cell.length);
  let n = 0;
  for (let i = 0; i < cell.length; i++) {
    if (kelId >= 0 && kel[i] !== kelId) continue;
    if (cls !== 'all' && depth) {
      const d = cell[i] < depth.length ? depth[cell[i]] : 0;
      if (cls === 'dry') { if (d > 0) continue; } else if (cls === 'wet') { if (d <= 0) continue; } else {
        if (d <= 0) continue;
        if (depthClassOf(d) !== (cls === 'c0' ? 0 : cls === 'c1' ? 1 : 2)) continue;
      }
    }
    out[n++] = i;
  }
  return out.subarray(0, n);
}

/** Visible slice of a fixed-row-height list (end exclusive). */
export function virtualWindow(scrollTop: number, viewH: number, rowH: number, total: number, overscan = 6): { start: number; end: number } {
  const start = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const end = Math.min(total, Math.ceil((scrollTop + viewH) / rowH) + overscan);
  return { start, end: Math.max(start, end) };
}
