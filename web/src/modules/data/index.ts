// Data view: kelurahan / ruas struktur / bangunan / dataset tables for the active scenario, with sort, filter, CSV.
import { freeboard } from '../../core/projections';
import type { Assets, DatasetEntry } from '../../core/loader';
import { store } from '../../state';
import { createBadge, type BadgeStatus } from '../../ui/badges';
import { el } from '../../ui/dom';
import { analysis, type AnalysisState } from '../analysis';
import { buildingsPerKel, depthClassOf, type BuildingsAttrs, type BuildingsData } from '../exposure/logic';
import type { Exporter } from '../buildings/actions';
import { buildingId, HEIGHT_SRC_LABEL, type BuildingsGeom } from '../buildings/geom';
import { registry } from '../gsw/registry';
import { segmentRows } from '../summary/answer';
import { SSP_LABEL, SUBSIDENCE_LABEL, csvCell, nfDec, nfInt, nfSigned } from '../summary/logic';
import { composeWL, type SlrJson } from '../rob/logic';
import { mapResults } from '../rob/results';
import {
  KEL0_NAME, buildKelRows, filterBuildings, filterKelRows, kelTotals, sortRows, titleCase, virtualWindow,
  type DepthFilter, type KelSortKey, type KelTableRow, type SortDir,
} from './logic';

export interface DataCtx {
  assets: Assets;
  buildings: BuildingsData | null;
  attrs: BuildingsAttrs | null;
  openUpload(): void;
  exportStructures(): void;
  geom: BuildingsGeom | null;
  exporter: Exporter | null;
  /** Fly to a building (Peta view) and highlight it. */
  flyToBuilding(i: number): void;
}

type TabId = 'kel' | 'ruas' | 'bang' | 'data';
const NONE = 'tidak tercatat';
const NODATA_TXT = 'belum ada data';
const ROW_H = 36;

function download(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF', text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
const toCsv = (head: string[], rows: (string | number | null)[][]): string => [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');

export function initData(root: HTMLElement, ctx: DataCtx): { onShow(): void } {
  const a = ctx.assets;
  const page = el('div', 'page');
  root.replaceChildren(page);
  const tide = a.tide as { levels_m: Record<string, number> } | undefined;
  const slr = a.slr as SlrJson | undefined;
  const vel = a.grids.vel?.data as Int16Array | undefined;
  const kelMeta = a.buildings?.kel ?? [];
  const kelSlots = Math.max(0, ...kelMeta.map((k) => k.kel_id)) + 1;
  const kelName = new Map<number, string>(kelMeta.map((k) => [k.kel_id, k.name]));
  kelName.set(0, KEL0_NAME);
  const perKel = ctx.buildings ? buildingsPerKel(ctx.buildings.kel, kelSlots) : new Uint32Array(kelSlots);
  const popByKel = new Map<number, number>((a.population ?? []).map((r) => [r.kel_id, r.pop]));
  const dem = a.grids.dem;

  let tab: TabId = 'kel';
  let sortKey: KelSortKey = 'w2100';
  let sortDir: SortDir = 'desc';
  let query = '', kecFilter = '';
  let depthFilter: DepthFilter = 'all';
  let kelFilter = -1;
  let visibleKel: KelTableRow[] = [];
  let visibleBuildings: Uint32Array = new Uint32Array(0);

  // ---- header ----
  const scenP = el('p');
  const csvBtn = el('button', 'btn btn-ghost', 'Unduh CSV'); csvBtn.type = 'button';
  const gjBtn = el('button', 'btn btn-ghost', 'Unduh GeoJSON'); gjBtn.type = 'button';
  gjBtn.addEventListener('click', () => ctx.exportStructures());
  const head = el('div', 'page-head');
  const hl = el('div'); hl.append(el('h1', undefined, 'Data per aset'), scenP);
  const act = el('div', 'btnrow'); act.append(csvBtn, gjBtn);
  head.append(hl, act);

  const tabsEl = el('div', 'subtabs'); tabsEl.setAttribute('role', 'tablist'); tabsEl.setAttribute('aria-label', 'Jenis aset');
  const tabBtns = new Map<TabId, { b: HTMLButtonElement; cnt: HTMLElement }>();
  const TABS: [TabId, string][] = [['kel', 'Kelurahan'], ['ruas', 'Ruas struktur'], ['bang', 'Bangunan'], ['data', 'Dataset']];
  for (const [id, label] of TABS) {
    const b = el('button', 'subtab'); b.type = 'button'; b.setAttribute('role', 'tab'); b.id = `dtab-${id}`; b.setAttribute('aria-controls', 'dpanel');
    const cnt = el('span', 'cnt'); b.append(label, ' ', cnt);
    b.addEventListener('click', () => select(id));
    b.addEventListener('keydown', (ev) => {
      const i = TABS.findIndex((t) => t[0] === id);
      const n = ev.key === 'ArrowRight' ? i + 1 : ev.key === 'ArrowLeft' ? i - 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? TABS.length - 1 : -1;
      if (n < 0) return;
      ev.preventDefault();
      const t = TABS[(n + TABS.length) % TABS.length][0];
      select(t); tabBtns.get(t)!.b.focus();
    });
    tabBtns.set(id, { b, cnt }); tabsEl.append(b);
  }
  const panel = el('div'); panel.id = 'dpanel'; panel.setAttribute('role', 'tabpanel'); panel.style.cssText = 'display:flex;flex-direction:column;gap:20px';
  page.append(head, tabsEl, panel);

  function select(id: TabId): void {
    tab = id;
    for (const [t, x] of tabBtns) { x.b.setAttribute('aria-selected', String(t === id)); x.b.tabIndex = t === id ? 0 : -1; }
    panel.setAttribute('aria-labelledby', `dtab-${id}`);
    gjBtn.hidden = id !== 'ruas';
    csvBtn.hidden = id === 'bang';
    build();
  }

  // ================= Kelurahan =================
  const kelTools = el('div', 'tools'); kelTools.dataset.methods = 'exposure';
  const qIn = el('input'); qIn.type = 'search'; qIn.placeholder = 'mis. Marunda';
  qIn.addEventListener('input', () => { query = qIn.value; kelBody(); });
  const kecSel = el('select');
  kecSel.addEventListener('change', () => { kecFilter = kecSel.value; kelBody(); });
  const kelNote = el('span', 'tools-note');
  const mkTool = (label: string, input: HTMLElement): HTMLElement => { const l = el('label', undefined, label); l.append(input); return l; };
  kelTools.append(mkTool('Cari kelurahan', qIn), mkTool('Kecamatan', kecSel), kelNote);
  const kelTable = el('table', 'tbl');
  const kelWrap = el('div', 'tblwrap'); kelWrap.tabIndex = 0; kelWrap.setAttribute('role', 'region'); kelWrap.setAttribute('aria-label', 'Tabel keterpaparan bangunan per kelurahan');
  kelWrap.append(kelTable);
  const kelFoot = el('p', 'muted small'); kelFoot.style.maxWidth = '90ch';
  kelFoot.textContent = 'Tapak bangunan: Dinas CKTRP DKI Jakarta (Nyata); tinggi Indikatif. "Bagian di AOI" adalah porsi luas kelurahan di dalam wilayah studi; penduduk kelurahan yang terpotong dikalikan porsi ini.';
  const COLS: { key: KelSortKey; label: string; left?: boolean }[] = [
    { key: 'name', label: 'Kelurahan', left: true }, { key: 'kec', label: 'Kecamatan', left: true }, { key: 'frac', label: 'Bagian di AOI' },
    { key: 'n', label: 'Bangunan' }, { key: 'w2050', label: 'Tergenang 2050' }, { key: 'w2100', label: 'Tergenang 2100' },
    { key: 'deep2100', label: 'Lebih dari 1 m, 2100' }, { key: 'pop', label: 'Penduduk' },
  ];
  function kelHead(): void {
    const thead = el('thead'); const tr = el('tr');
    for (const c of COLS) {
      const th = el('th'); th.scope = 'col'; if (c.left) th.className = 'l';
      if (sortKey === c.key) th.setAttribute('aria-sort', sortDir === 'asc' ? 'ascending' : 'descending');
      const b = el('button'); b.type = 'button';
      b.append(c.label, el('span', undefined, sortKey === c.key ? (sortDir === 'asc' ? '▴' : '▾') : ''));
      b.children[0]?.setAttribute('aria-hidden', 'true');
      b.addEventListener('click', () => {
        if (sortKey === c.key) sortDir = sortDir === 'asc' ? 'desc' : 'asc'; else { sortKey = c.key; sortDir = c.left ? 'asc' : 'desc'; }
        kelHead(); kelBody();
      });
      th.append(b); tr.append(th);
    }
    thead.append(tr);
    const old = kelTable.querySelector('thead');
    if (old) old.replaceWith(thead); else kelTable.prepend(thead);
  }
  function kelAll(): KelTableRow[] {
    const s: AnalysisState = analysis.get();
    return buildKelRows(kelMeta, perKel, s.ref[2050]?.kel ?? null, s.ref[2100]?.kel ?? null, popByKel);
  }
  function kelBody(): void {
    const all = kelAll();
    const kecs = [...new Set(all.map((r) => r.kec))].sort((x, y) => x.localeCompare(y, 'id'));
    if (kecSel.options.length !== kecs.length + 1) {
      kecSel.replaceChildren(new Option('Semua', ''), ...kecs.map((k) => new Option(k, k)));
      kecSel.value = kecFilter;
    }
    visibleKel = sortRows(filterKelRows(all, query, kecFilter), sortKey, sortDir);
    const filtered = visibleKel.length !== all.length;
    const sc = analysis.get();
    kelNote.textContent = `${visibleKel.length} baris, diurutkan menurut ${COLS.find((c) => c.key === sortKey)!.label.toLowerCase()}${sc.ref[2100] ? '' : '; angka genangan masih dihitung'}`;
    const max = Math.max(1, ...visibleKel.map((r) => r.w2100 ?? 0));
    const fmt = (v: number | null): string => (v === null ? '…' : nfInt(v));
    const tbody = el('tbody');
    for (const r of visibleKel) {
      const tr = el('tr');
      const td = (txt: string | Node, cls?: string): void => { const c = el('td', cls); c.append(txt); tr.append(c); };
      const name = el('td'); name.style.fontWeight = '600'; name.textContent = r.name; tr.append(name);
      td(r.kec, 'l dim');
      td(r.frac === null ? NONE : `${Math.round(r.frac * 100)}%`, r.frac === null ? 'dim' : '');
      td(nfInt(r.n)); td(fmt(r.w2050));
      const w = el('td'); const bar = el('span', 'bar'); bar.style.width = `${Math.max(2, Math.round(((r.w2100 ?? 0) / max) * 64))}px`;
      if (r.w2100 !== null) w.append(bar); w.append(fmt(r.w2100)); tr.append(w);
      td(fmt(r.deep2100));
      td(r.pop === null ? NODATA_TXT : nfInt(r.pop), 'dim');
      tbody.append(tr);
    }
    const t = kelTotals(visibleKel);
    const tfoot = el('tfoot'); const fr = el('tr');
    const cell = (txt: string, cls?: string): void => { const c = el('td', cls, txt); fr.append(c); };
    cell(filtered ? 'Total tampil' : 'Total AOI'); cell(''); cell('');
    cell(nfInt(t.n)); cell(t.w2050 === null ? '…' : nfInt(t.w2050)); cell(t.w2100 === null ? '…' : nfInt(t.w2100));
    cell(t.deep2100 === null ? '…' : nfInt(t.deep2100)); cell(t.pop === null ? NODATA_TXT : nfInt(t.pop), 'dim');
    tfoot.append(fr);
    kelTable.querySelector('tbody')?.remove(); kelTable.querySelector('tfoot')?.remove();
    kelTable.append(tbody, tfoot);
    tabBtns.get('kel')!.cnt.textContent = String(all.length);
  }

  // ================= Ruas struktur =================
  function ruasView(): HTMLElement {
    const box = el('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:12px';
    const s = store.get();
    if (!tide || !slr || !vel) { box.append(el('p', 'muted', 'Data pasut / SLR / laju turun tidak termuat; tabel ruas tidak dapat dihitung.')); return box; }
    const wl = (t: number): number => composeWL(tide.levels_m, slr, s, s.percentile, t);
    const rows = segmentRows(registry.all(), s.structures, vel, wl);
    tabBtns.get('ruas')!.cnt.textContent = String(rows.length);
    if (!rows.length) {
      const c = el('div', 'empty-card');
      c.dataset.methods = 'crest';
      c.append(el('b', undefined, 'Belum ada ruas struktur'),
        el('p', undefined, 'Tabel ini akan menampilkan tinggi puncak C₀, tahun selesai, laju turun struktur, freeboard 2050, freeboard minimum dan tahun pertama terlimpas untuk setiap ruas tanggul NCICD dan GSW 3.3.'));
      const r = el('div', 'btnrow'); r.style.justifyContent = 'center';
      const go = el('a', 'btn btn-primary', 'Gambar ruas di peta'); go.href = '#/peta';
      const up = el('button', 'btn btn-ghost', 'Unggah structures.geojson'); up.type = 'button'; up.addEventListener('click', () => ctx.openUpload());
      r.append(go, up); c.append(r); box.append(c);
      return box;
    }
    const wrap = el('div', 'tblwrap'); wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Tabel ruas struktur');
    const t = el('table', 'tbl'); t.style.minWidth = '860px';
    t.innerHTML = '<thead><tr><th scope="col" class="l">Ruas</th><th scope="col" class="l">Status</th><th scope="col">C₀ (m)</th><th scope="col">Selesai e<sub>k</sub></th><th scope="col">v<sub>s</sub> (mm/thn)</th><th scope="col">F 2050 (m)</th><th scope="col">F min (m)</th><th scope="col">Tahun F &lt; 0</th></tr></thead>';
    const tb = el('tbody');
    for (const r of rows) {
      const tr = el('tr');
      const c0 = r.state.crest0_m, e0 = r.state.end_year;
      const first = el('td'); first.style.fontWeight = '600'; first.textContent = `${r.id}${r.kind === 'ncicd' ? ' (NCICD)' : ''}`;
      const stc = el('td', 'l'); stc.append(createBadge(r.status as BadgeStatus));
      const f = (v: string, cls?: string): HTMLElement => el('td', cls, v);
      const inc = !r.params;
      const f2050 = r.params ? (r.f2050 === null ? `belum selesai (e = ${r.params.endYear})` : nfDec(r.f2050)) : 'belum aktif';
      const fmin = r.ind?.minFreeboardM != null ? `${nfDec(r.ind.minFreeboardM)} (${r.ind.minFreeboardYear})` : inc ? 'belum aktif' : NONE;
      const firstYear = !r.ind ? 'belum aktif' : r.ind.firstOvertopYear !== null ? String(r.ind.firstOvertopYear) : r.ind.minFreeboardM === null ? NONE : 'tidak terlimpas s.d. 2100';
      const over = r.ind?.firstOvertopYear != null;
      tr.append(first, stc, f(c0 === null ? NONE : nfDec(c0, 1), c0 === null ? 'dim' : ''), f(e0 === null ? NONE : String(e0), e0 === null ? 'dim' : ''),
        f(r.params ? nfSigned(r.params.settleMPerYr * 1000, 1) : NONE, r.params ? '' : 'dim'), f(f2050, inc ? 'dim' : ''), f(fmin, inc ? 'dim' : ''),
        f(firstYear, over ? 'bad' : inc ? 'dim' : ''));
      if (over) tr.lastElementChild!.setAttribute('style', 'color:var(--danger);font-weight:700');
      tb.append(tr);
    }
    t.append(tb); wrap.append(t);
    const rn = el('p', 'muted small', `F = C(t) − WL(t) untuk ${SSP_LABEL[s.ssp]} ${s.percentile}, air tenang tanpa limpasan gelombang (METHODS §3). v_s diisi dari rata-rata InSAR sepanjang ruas bila pengguna tidak menimpa.`);
    rn.dataset.methods = 'crest';
    box.append(wrap, rn);
    gjBtn.disabled = !registry.all().some((x) => x.drawn);
    gjBtn.title = gjBtn.disabled ? 'Hanya ruas yang digambar di aplikasi dapat diunduh' : '';
    return box;
  }
  function ruasCsv(): string {
    const s = store.get();
    if (!tide || !slr || !vel) return '';
    const wl = (t: number): number => composeWL(tide.levels_m, slr, s, s.percentile, t);
    return toCsv(['ruas', 'status', 'C0_m', 'selesai', 'vs_mm_per_thn', 'F2050_m', 'Fmin_m', 'tahun_Fmin', 'tahun_F_negatif'],
      segmentRows(registry.all(), s.structures, vel, wl).map((r) => [r.id, r.status, r.state.crest0_m ?? NONE, r.state.end_year ?? NONE,
        r.params ? Math.round(r.params.settleMPerYr * 1e4) / 10 : NONE, r.f2050 === null ? (r.params ? 'belum selesai' : 'belum aktif') : Math.round(r.f2050 * 100) / 100,
        r.ind?.minFreeboardM != null ? Math.round(r.ind.minFreeboardM * 100) / 100 : NONE, r.ind?.minFreeboardYear ?? NONE,
        r.ind?.firstOvertopYear ?? (r.ind ? 'tidak terlimpas s.d. 2100' : 'belum aktif')]));
  }
  void freeboard;

  // ================= Bangunan =================
  // Default list = buildings affected in the shown year (d > 0 at the centroid cell); a switch shows all buildings.
  type BSort = 'id' | 'kel' | 'h' | 'z0' | 'dep';
  let showAll = false;
  let bSortKey: BSort = 'dep';
  let bSortDir: SortDir = 'desc';
  const geom = ctx.geom;
  const bTools = el('div', 'tools'); bTools.dataset.methods = 'exposure';
  const clsSel = el('select');
  const clsOpts: [DepthFilter, string][] = [['all', 'Semua kelas'], ['c0', 'Kurang dari 0,3 m'], ['c1', '0,3–1 m'], ['c2', 'Lebih dari 1 m'], ['dry', 'Kering']];
  for (const [v, t] of clsOpts) clsSel.append(new Option(t, v));
  clsSel.addEventListener('change', () => { depthFilter = clsSel.value as DepthFilter; bFilter(); });
  const bKelSel = el('select');
  bKelSel.addEventListener('change', () => { kelFilter = Number(bKelSel.value); bFilter(); });
  const allIn = el('input'); allIn.type = 'checkbox';
  allIn.addEventListener('change', () => { showAll = allIn.checked; syncClsOptions(); bFilter(); });
  const allLbl = el('label', 'check'); allLbl.append(allIn, el('span', undefined, 'Tampilkan semua bangunan'));
  const bNote = el('span', 'tools-note');
  const dlRow = el('div', 'btnrow');
  const dlCsv = el('button', 'btn small', 'Unduh bangunan terdampak (CSV)'); dlCsv.type = 'button';
  const dlGeo = el('button', 'btn small', 'Unduh bangunan terdampak (GeoJSON)'); dlGeo.type = 'button';
  dlCsv.disabled = dlGeo.disabled = !ctx.exporter;
  dlCsv.addEventListener('click', () => ctx.exporter?.csv());
  dlGeo.addEventListener('click', () => ctx.exporter?.geojson());
  dlRow.append(dlCsv, dlGeo);
  bTools.append(mkTool('Kelas kedalaman', clsSel), mkTool('Kelurahan', bKelSel), allLbl, dlRow, bNote);
  /** "Kering" only makes sense when all buildings are listed. */
  function syncClsOptions(): void {
    const dry = [...clsSel.options].find((o) => o.value === 'dry')!;
    dry.disabled = !showAll;
    if (!showAll && depthFilter === 'dry') { depthFilter = 'all'; clsSel.value = 'all'; }
  }
  const vlist = el('div', 'vlist');
  const vhead = el('div', 'vhead');
  const BCOLS: { key: BSort | null; label: string }[] = [
    { key: 'id', label: 'ID' }, { key: 'kel', label: 'Kelurahan' }, { key: 'h', label: 'Tinggi (m), sumber' }, { key: 'z0', label: 'z₀ (m)' },
    { key: 'dep', label: 'Kedalaman (m)' }, { key: null, label: 'Kelas' },
  ];
  const bHeadBtns: { b: HTMLButtonElement; c: (typeof BCOLS)[number] }[] = [];
  for (const c of BCOLS) {
    if (!c.key) { vhead.append(el('span', undefined, c.label)); continue; }
    const sp = el('span'); const b = el('button'); b.type = 'button'; b.style.cssText = 'all:unset;cursor:pointer;font-weight:700';
    b.addEventListener('click', () => {
      if (bSortKey === c.key) bSortDir = bSortDir === 'asc' ? 'desc' : 'asc'; else { bSortKey = c.key!; bSortDir = c.key === 'id' || c.key === 'kel' ? 'asc' : 'desc'; }
      bFilter();
    });
    sp.append(b); vhead.append(sp); bHeadBtns.push({ b, c });
  }
  const vscroll = el('div', 'vscroll'); vscroll.tabIndex = 0; vscroll.setAttribute('role', 'region'); vscroll.setAttribute('aria-label', 'Daftar bangunan, gulir untuk melihat lebih banyak');
  const vspacer = el('div', 'vspacer');
  vscroll.append(vspacer);
  const vfoot = el('div', 'vfoot', 'Klik baris untuk terbang ke bangunan di Peta 3D dan menyorotnya. Tapak: Dinas CKTRP DKI Jakarta (Nyata); tinggi Indikatif (hanya visualisasi). z₀ = rerata DTM di bawah tapak; kedalaman dari hitungan tahun yang sedang dipilih.');
  vlist.append(vhead, vscroll, vfoot);
  const CLS_TXT = ['kurang dari 0,3 m', '0,3–1 m', 'lebih dari 1 m'];
  const CLS_VAR = ['--bld-1', '--bld-2', '--bld-3']; // building ramp, same as the LOD1 layer
  const bDepth = (i: number, depth: Int16Array | null): number | null => (depth ? depth[ctx.buildings!.cell[i]] : null);
  const hOf = (i: number): number | null => (ctx.attrs && ctx.attrs.heightDm[i] > 0 ? ctx.attrs.heightDm[i] / 10 : null);
  function sortBuildings(idx: Uint32Array, depth: Int16Array | null): Uint32Array {
    const mul = bSortDir === 'asc' ? 1 : -1;
    const val = (i: number): number | string | null => {
      switch (bSortKey) {
        case 'id': return geom ? geom.tile[i] * 1e7 + geom.rowInTile[i] : i;
        case 'kel': return kelName.get(ctx.buildings!.kel[i]) ?? '';
        case 'h': return hOf(i);
        case 'z0': return ctx.attrs && ctx.attrs.z0Cm[i] !== -32768 ? ctx.attrs.z0Cm[i] : null;
        default: { const d = bDepth(i, depth); return d !== null && d > 0 ? d : null; }
      }
    };
    const arr = Array.from(idx);
    const keys = new Map<number, number | string | null>();
    for (const i of arr) keys.set(i, val(i));
    arr.sort((x, y) => {
      const a = keys.get(x)!, b = keys.get(y)!;
      if (a === null || b === null) return a === b ? x - y : a === null ? 1 : -1; // nulls last
      const c = typeof a === 'string' ? a.localeCompare(b as string, 'id') : (a as number) - (b as number);
      return c !== 0 ? c * mul : x - y;
    });
    return Uint32Array.from(arr);
  }
  function bFilter(): void {
    if (!ctx.buildings) return;
    const mr = mapResults.get();
    const eff: DepthFilter = !showAll && depthFilter === 'all' ? 'wet' : depthFilter;
    visibleBuildings = sortBuildings(filterBuildings(ctx.buildings.cell, ctx.buildings.kel, mr?.depth ?? null, eff, kelFilter), mr?.depth ?? null);
    vspacer.style.height = `${visibleBuildings.length * ROW_H}px`;
    vscroll.scrollTop = Math.min(vscroll.scrollTop, Math.max(0, visibleBuildings.length * ROW_H - vscroll.clientHeight));
    bNote.textContent = `${showAll ? '' : 'Terdampak: '}${nfInt(visibleBuildings.length)} dari ${nfInt(ctx.buildings.count)} bangunan${mr ? `, kedalaman tahun ${mr.year}` : ''}`;
    for (const { b, c } of bHeadBtns) {
      const lab = c.key === 'dep' && mr ? `Kedalaman ${mr.year} (m)` : c.label;
      b.textContent = `${lab}${bSortKey === c.key ? (bSortDir === 'asc' ? ' ▴' : ' ▾') : ''}`;
      (b.parentElement as HTMLElement).setAttribute('aria-sort', bSortKey === c.key ? (bSortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    }
    bRows();
  }
  function bRows(): void {
    if (!ctx.buildings) return;
    const { start, end } = virtualWindow(vscroll.scrollTop, vscroll.clientHeight || 480, ROW_H, visibleBuildings.length);
    const mr = mapResults.get();
    const frag = document.createDocumentFragment();
    for (let j = start; j < end; j++) {
      const i = visibleBuildings[j];
      const d = bDepth(i, mr?.depth ?? null);
      const b = el('button', 'vrow'); b.type = 'button'; b.style.top = `${j * ROW_H}px`;
      const kn = kelName.get(ctx.buildings.kel[i]) ?? `Kelurahan ${ctx.buildings.kel[i]}`;
      const z0 = ctx.attrs && ctx.attrs.z0Cm[i] !== -32768 ? nfDec(ctx.attrs.z0Cm[i] / 100) : NONE;
      const h = hOf(i);
      const hTxt = h === null ? NONE : `${nfDec(h, 1)} ${geom ? HEIGHT_SRC_LABEL[geom.heightSrc[i]] : ''}`;
      const dep = d === null ? '…' : d > 0 ? nfDec(d / 100) : 'kering';
      const id = geom ? buildingId(geom, i) : String(i + 1);
      b.append(el('span', undefined, id), el('span', undefined, kn), el('span', undefined, hTxt), el('span', undefined, z0), el('span', undefined, dep));
      const cl = el('span', 'cls');
      if (d !== null && d > 0) { const k = depthClassOf(d); const sw = el('i', 'sw'); sw.style.background = `var(${CLS_VAR[k]})`; cl.append(sw, CLS_TXT[k]); } else cl.append(d === null ? '…' : 'tidak tergenang');
      b.append(cl);
      b.setAttribute('aria-label', `Bangunan ${id}, ${kn}, kedalaman ${dep}. Terbang ke bangunan di Peta 3D`);
      b.addEventListener('click', () => { location.hash = '#/peta'; ctx.flyToBuilding(i); });
      frag.append(b);
    }
    vspacer.replaceChildren(frag);
  }
  vscroll.addEventListener('scroll', () => requestAnimationFrame(bRows), { passive: true });
  function bangView(): HTMLElement {
    const box = el('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:12px';
    if (!ctx.buildings || !dem) { box.append(el('p', 'muted', 'Data bangunan (buildings_index) tidak tersedia.')); return box; }
    if (bKelSel.options.length === 0) {
      bKelSel.append(new Option('Semua', '-1'));
      const opts = [...kelName].filter(([k]) => perKel[k] > 0).sort((x, y) => x[1].localeCompare(y[1], 'id'));
      for (const [k, n] of opts) bKelSel.append(new Option(n, String(k)));
    }
    syncClsOptions();
    box.append(bTools, vlist);
    tabBtns.get('bang')!.cnt.textContent = nfInt(ctx.buildings.count);
    queueMicrotask(bFilter);
    return box;
  }

  // ================= Dataset =================
  const dsCell = (v: unknown): string => (v === null || v === undefined || v === '' ? NONE : String(v));
  function dataView(): HTMLElement {
    const list: DatasetEntry[] = a.datasets ?? [];
    tabBtns.get('data')!.cnt.textContent = String(list.length);
    if (!a.datasets) { const p = el('p', 'muted', 'datasets.json tidak termuat; daftar sumber data tidak tersedia.'); return p; }
    const wrap = el('div', 'tblwrap'); wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'Registri dataset');
    const t = el('table', 'tbl'); t.style.minWidth = '1000px';
    t.innerHTML = '<thead><tr><th scope="col" class="l">Dataset</th><th scope="col" class="l">Status</th><th scope="col" class="l">Pemilik</th><th scope="col" class="l">Resolusi</th><th scope="col" class="l">Datum vertikal</th><th scope="col" class="l">Epoch</th><th scope="col" class="l">Lisensi</th></tr></thead>';
    const tb = el('tbody');
    for (const d of list) {
      const tr = el('tr');
      const n = el('td'); n.style.fontWeight = '600'; n.className = 'wrap'; n.textContent = d.title;
      const s = el('td', 'l'); s.append(createBadge(d.status));
      const cells = [d.owner, d.resolution, d.vertical_datum, d.epoch, d.licence].map((v, i) => {
        const c = el('td', i === 1 ? 'l wrap' : 'l dim', dsCell(v)); if (v === null || v === undefined || v === '') c.style.fontStyle = 'italic'; return c;
      });
      tr.append(n, s, ...cells); tb.append(tr);
    }
    t.append(tb); wrap.append(t);
    const box = el('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:12px';
    const note = el('p', 'muted small', 'Semua layer berstatus Sintetis atau Indikatif punya keterbatasan; lihat Keterbatasan sebelum memakai angka.'); note.dataset.methods = 'limitations';
    box.append(wrap, note);
    return box;
  }
  function dataCsv(): string {
    return toCsv(['id', 'dataset', 'status', 'pemilik', 'resolusi', 'datum_vertikal', 'epoch', 'lisensi', 'sumber'],
      (a.datasets ?? []).map((d) => [d.id, d.title, d.status, dsCell(d.owner), dsCell(d.resolution), dsCell(d.vertical_datum), dsCell(d.epoch), dsCell(d.licence), dsCell(d.source_url)]));
  }

  function kelCsv(): string {
    return toCsv(['kelurahan', 'kecamatan', 'bagian_di_AOI_persen', 'bangunan', 'tergenang_2050', 'tergenang_2100', 'lebih_dari_1m_2100', 'penduduk'],
      visibleKel.map((r) => [r.name, r.kec, r.frac === null ? NONE : Math.round(r.frac * 100), r.n, r.w2050 ?? '', r.w2100 ?? '', r.deep2100 ?? '',
        r.pop === null ? NODATA_TXT : Math.round(r.pop)]));
  }

  csvBtn.addEventListener('click', () => {
    const f = { kel: ['kelurahan', kelCsv], ruas: ['ruas_struktur', ruasCsv], data: ['dataset', dataCsv] } as const;
    if (tab === 'bang') return;
    const [name, fn] = f[tab];
    download(`selaras_${name}.csv`, fn());
  });

  function scenarioLine(): void {
    const s = store.get();
    const gsw = registry.all().filter((x) => x.kind === 'gsw33' && s.structures[x.id]).length;
    scenP.textContent = `Skenario: ${SSP_LABEL[s.ssp]}, persentil ${s.percentile.slice(1)}, pasut ${s.tide}, penurunan tanah ${SUBSIDENCE_LABEL[s.subsidence]}, ${gsw ? `dengan GSW (${gsw} ruas)` : 'tanpa GSW'}.`;
  }

  function build(): void {
    scenarioLine();
    panel.replaceChildren();
    csvBtn.disabled = false;
    if (tab === 'kel') {
      if (!ctx.buildings) { panel.append(el('p', 'muted', 'Data bangunan (buildings_index) tidak tersedia; tabel kelurahan tidak dapat dihitung.')); csvBtn.disabled = true; return; }
      kelHead(); kelBody();
      panel.append(kelTools, kelWrap, kelFoot);
    } else if (tab === 'ruas') panel.append(ruasView());
    else if (tab === 'bang') { panel.append(bangView()); csvBtn.disabled = true; }
    else panel.append(dataView());
  }

  // counts on tabs even before they are opened
  tabBtns.get('kel')!.cnt.textContent = String(kelAll().length);
  tabBtns.get('ruas')!.cnt.textContent = String(registry.all().filter((x) => store.get().structures[x.id]).length);
  tabBtns.get('bang')!.cnt.textContent = ctx.buildings ? nfInt(ctx.buildings.count) : '0';
  tabBtns.get('data')!.cnt.textContent = String((a.datasets ?? []).length);

  let dirty = true;
  const visible = (): boolean => !root.hidden;
  let raf = 0;
  const request = (): void => {
    if (!visible()) { dirty = true; return; }
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0; dirty = false;
      scenarioLine();
      if (tab === 'kel' && ctx.buildings) kelBody();
      else if (tab === 'ruas') { panel.replaceChildren(ruasView()); }
      else if (tab === 'bang') bFilter();
    });
  };
  store.subscribe(request); registry.subscribe(request); analysis.subscribe(request); mapResults.subscribe(request);
  select('kel');
  return { onShow() { if (dirty) request(); } };
}
