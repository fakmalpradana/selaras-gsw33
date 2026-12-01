// Pure logic for the Ringkasan view: number formats, driver decomposition, headline text, SVG area chart.
// Nothing here invents a value: every number comes from the engine, datasets.json or the user's scenario.
import { NODATA } from '../../core/hydro';
import type { Status } from '../../core/loader';

export const nfInt = (v: number): string => Math.round(v).toLocaleString('id-ID');
export const nfDec = (v: number, d = 2): string => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Signed with a true minus sign, e.g. "+0,92" / "−0,74". */
export const nfSigned = (v: number, d = 2): string => (v < 0 ? '−' : '+') + nfDec(Math.abs(v), d);

export const SSP_LABEL: Record<string, string> = { ssp126: 'SSP1-2.6', ssp245: 'SSP2-4.5', ssp585: 'SSP5-8.5' };
export const SUBSIDENCE_LABEL: Record<string, string> = {
  trend: 'tren berlanjut', control: 'pengendalian air tanah', stop: 'berhenti pada tahun t_s',
};

/** Worst status wins (Sintetis > Indikatif > Nyata): a number built from several layers is only as good as the weakest. */
export function combineStatus(list: readonly (Status | undefined)[]): Status | null {
  const known = list.filter((x): x is Status => !!x);
  if (!known.length) return null;
  return known.includes('Sintetis') ? 'Sintetis' : known.includes('Indikatif') ? 'Indikatif' : 'Nyata';
}

export interface VelStats { n: number; medianMmYr: number | null; minMmYr: number | null }
/** Median / minimum of v (mm/yr) over land cells (sea = 0) with valid v. Exact median via a counting histogram (int16 values). */
export function landVelStats(vel: Int16Array, sea: Uint8Array): VelStats {
  const hist = new Uint32Array(65536);
  let n = 0, min = Infinity;
  for (let i = 0; i < vel.length; i++) {
    const v = vel[i];
    if (v === NODATA || sea[i] === 1) continue;
    hist[v + 32768]++; n++;
    if (v < min) min = v;
  }
  if (!n) return { n: 0, medianMmYr: null, minMmYr: null };
  const target = Math.floor((n - 1) / 2);
  let acc = 0, med = 0;
  for (let b = 0; b < 65536; b++) { acc += hist[b]; if (acc > target) { med = b - 32768; break; } }
  return { n, medianMmYr: med, minMmYr: min };
}

export interface Drivers {
  tideM: number; slrM: number; etaM: number;
  /** Rise above the tide level: ΔSLR + η (METHODS §1). The tide level is context, not part of the rise. */
  riseM: number;
  /** WL(t) = tide + rise. */
  wlM: number;
  /** Fractions of the rise bar (ΔSLR : η), by absolute size; sum = 1. */
  fracSlr: number; fracEta: number;
  /** Median subsidence over g years (m, negative = sinking); null when v is unavailable. */
  subsidenceM: number | null;
  /** Bar widths relative to max(|rise|, |subsidence|). */
  fracRise: number; fracSub: number;
  /** |subsidence| / |ΔSLR(t) − ΔSLR(t_d) + η|: both over the same period t_d..t; null when undefined. */
  ratio: number | null;
  /** ΔSLR(t) − ΔSLR(t_d) + η (m): sea-level rise over the subsidence period. */
  riseSinceTdM: number;
}

/** Rise = ΔSLR + η (METHODS §1); subsidence = median v × g(t) (METHODS §2). The tide level is reported separately. */
export function drivers(tideM: number, slrM: number, etaM: number, medianVelMmYr: number | null, g: number, slrAtTdM = 0): Drivers {
  const riseM = slrM + etaM;
  const abs = Math.abs(slrM) + Math.abs(etaM) || 1;
  const sub = medianVelMmYr === null ? null : (medianVelMmYr / 1000) * g;
  const scale = Math.max(Math.abs(riseM), Math.abs(sub ?? 0)) || 1;
  return {
    tideM, slrM, etaM, riseM, wlM: tideM + riseM,
    fracSlr: Math.abs(slrM) / abs, fracEta: Math.abs(etaM) / abs,
    subsidenceM: sub, fracRise: Math.abs(riseM) / scale, fracSub: Math.abs(sub ?? 0) / scale,
    riseSinceTdM: slrM - slrAtTdM + etaM,
    ratio: sub === null || slrM - slrAtTdM + etaM === 0 ? null : Math.abs(sub) / Math.abs(slrM - slrAtTdM + etaM),
  };
}

export interface HeadlineArgs { area2026: number | null; area2100: number | null; hasGsw: boolean; base2100?: number | null }
export function headline(a: HeadlineArgs): string {
  if (a.area2026 === null || a.area2100 === null) return 'Menghitung luas genangan untuk skenario aktif…';
  const lead = a.hasGsw ? 'Dengan ruas GSW yang dimasukkan' : 'Tanpa GSW';
  const tail = a.hasGsw && a.base2100 != null ? ` (tanpa GSW: ${nfInt(a.base2100)} ha)` : '';
  return `${lead}, genangan rob meluas dari ${nfInt(a.area2026)} ha pada 2026 menjadi ${nfInt(a.area2100)} ha pada 2100${tail}.`;
}

export interface KelRow { kel: number; name: string; wet: number; gt1: number }
/** Top-n kelurahan by wet buildings (all classes) from a kel*3+class count array; ties keep id order. */
export function topKel(counts: Uint32Array | null, names: ReadonlyMap<number, string>, n = 6): KelRow[] {
  if (!counts) return [];
  const rows: KelRow[] = [];
  for (let k = 0; k * 3 < counts.length; k++) {
    const wet = counts[k * 3] + counts[k * 3 + 1] + counts[k * 3 + 2];
    if (wet > 0) rows.push({ kel: k, name: names.get(k) ?? `Kelurahan ${k}`, wet, gt1: counts[k * 3 + 2] });
  }
  rows.sort((a, b) => b.wet - a.wet || a.kel - b.kel);
  return rows.slice(0, n);
}

/** Axis top and ticks: 1/2/2.5/5 x 10^k step, at most 5 intervals. */
export function niceScale(max: number): { top: number; step: number; ticks: number[] } {
  if (!(max > 0)) return { top: 1, step: 1, ticks: [0, 1] };
  const pow = Math.pow(10, Math.floor(Math.log10(max / 5)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => max / s <= 5) ?? 10 * pow;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 1000; v += step) ticks.push(v);
  return { top, step, ticks };
}

export interface ChartArgs {
  years: number[];
  p17: number[]; p83: number[];
  /** Active percentile line (with GSW when segments exist). */
  active: number[];
  /** "Tanpa GSW" curve; null = no GSW segments. */
  base: number[] | null;
  selectedYear: number;
  overtopYear: number | null;
  percentileLabel: string;
}

const X0 = 56, X1 = 744, Y0 = 248, Y1 = 16;
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Inline SVG (viewBox 760 x 280) in the mock's geometry; colours are CSS variables so Siang/Malam need no redraw. */
export function areaChartSvg(a: ChartArgs): string {
  const X = (y: number): number => X0 + ((y - 2026) / 74) * (X1 - X0);
  const finite = (arr: number[]): number[] => arr.filter((v) => Number.isFinite(v));
  const maxV = Math.max(0, ...finite(a.p83), ...finite(a.active), ...finite(a.base ?? []));
  const sc = niceScale(maxV);
  const Y = (v: number): number => Y0 - (v / sc.top) * (Y0 - Y1);
  const pts = (arr: number[]): [number, number][] => a.years.flatMap((y, i) => (Number.isFinite(arr[i]) ? [[X(y), Y(arr[i])] as [number, number]] : []));
  const path = (p: [number, number][]): string => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const up = pts(a.p83), dn = pts(a.p17).reverse();
  const band = up.length > 1 && dn.length > 1 ? `${path(up)} ${path(dn).replace(/^M/, 'L')} Z` : '';
  const line = pts(a.active);
  const grid = sc.ticks.map((v) => `<line x1="${X0}" x2="${X1}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--rule)" stroke-width="1"/>` +
    `<text x="${X0 - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="var(--muted)">${nfInt(v)}${v === sc.top ? ' ha' : ''}</text>`).join('');
  const xt = [2026, 2040, 2050, 2060, 2070, 2080, 2090, 2100].map((y) =>
    `<text x="${X(y).toFixed(1)}" y="270" text-anchor="middle" font-size="12" fill="var(--muted)">${y}</text>`).join('');
  const sx = X(a.selectedYear);
  const selAnchor = sx > 560 ? 'end' : 'start';
  const sel = `<line x1="${sx.toFixed(1)}" x2="${sx.toFixed(1)}" y1="16" y2="248" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="4 4"/>` +
    `<text x="${(sx + (sx > 560 ? -8 : 8)).toFixed(1)}" y="28" text-anchor="${selAnchor}" font-size="12" font-weight="600" fill="var(--accent)">Tahun dipilih: ${a.selectedYear}</text>`;
  let over = '';
  if (a.overtopYear !== null && a.overtopYear >= 2026 && a.overtopYear <= 2100) {
    const ox = X(a.overtopYear);
    over = `<line x1="${ox.toFixed(1)}" x2="${ox.toFixed(1)}" y1="16" y2="248" stroke="var(--danger)" stroke-width="1.5"/>` +
      `<text x="${(ox + (ox > 560 ? -8 : 8)).toFixed(1)}" y="44" text-anchor="${ox > 560 ? 'end' : 'start'}" font-size="12" font-weight="600" fill="var(--danger)">Ruas GSW terlimpas ${a.overtopYear}</text>`;
  }
  const baseLine = a.base ? pts(a.base) : [];
  const baseSvg = baseLine.length > 1 ? `<path d="${path(baseLine)}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="6 4"/>` : '';
  const last = line[line.length - 1];
  const lastV = finite(a.active).pop();
  const endLbl = last && lastV !== undefined
    ? `<text x="740" y="${(last[1] - 10).toFixed(1)}" text-anchor="end" font-size="13" font-weight="700" fill="var(--ink)">${nfInt(lastV)} ha</text>` : '';
  const f0 = a.active[0], fN = a.active[a.active.length - 1];
  const rangeTxt = Number.isFinite(a.p17[a.p17.length - 1]) && Number.isFinite(a.p83[a.p83.length - 1])
    ? `, rentang p17 sampai p83 ${nfInt(a.p17[a.p17.length - 1])} sampai ${nfInt(a.p83[a.p83.length - 1])} ha` : '';
  const aria = Number.isFinite(f0) && Number.isFinite(fN)
    ? `Luas tergenang (${a.percentileLabel}) naik dari ${nfInt(f0)} ha pada ${a.years[0]} ke ${nfInt(fN)} ha pada ${a.years[a.years.length - 1]}${rangeTxt}`
    : 'Grafik luas tergenang per tahun sedang dihitung';
  return `<svg viewBox="0 0 760 280" role="img" aria-label="${esc(aria)}" class="areachart">${grid}${xt}` +
    (band ? `<path d="${band}" fill="var(--band)"/>` : '') + baseSvg +
    (line.length > 1 ? `<path d="${path(line)}" fill="none" stroke="var(--d2)" stroke-width="2.5"/>` : '') + over + sel + endLbl + '</svg>';
}

/** CSV cell escaping (RFC 4180): quote when it contains a comma, quote or newline. */
export function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
