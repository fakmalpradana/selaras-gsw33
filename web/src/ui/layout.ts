// Plain-DOM layout: left control panel, centre Cesium host, right indicators, bottom timeline, debug panel.
import { store, setYear, YEAR_MIN, YEAR_MAX, type AppState, type Ssp, type Percentile,
  type SubsidenceScenario, type TideLevel } from '../state';
import type { Assets } from '../core/loader';
import { createBadge, resolveLayers, BADGE_HINT } from './badges';
import { DEMO_PRESETS } from './presets';
import { BANNER_TEXT } from './about';

export interface RobIndicatorValues {
  wlM: number | null;
  wetAreaHa: number | null;
  meanZgM: number | null;
  wetVelNodataCells: number | null;
  wetVelNodataHa: number | null;
  busy: boolean;
  /** compare mode only: wet area without GSW (null = hide). */
  wetAreaBaseHa?: number | null;
  compare?: boolean;
}
export interface RobPanel {
  setIndicators(v: RobIndicatorValues): void;
  chartCanvas: HTMLCanvasElement;
  chartNote: HTMLElement;
  legend: HTMLElement;
}
/** DOM hooks the GSW module fills (editor, draw/export buttons, per-segment indicators). */
export interface GswPanel {
  structBox: HTMLElement;
  drawBtn: HTMLButtonElement;
  exportBtn: HTMLButtonElement;
  hint: HTMLElement;
  indBox: HTMLElement;
}
export interface ExposureCounts { lt03: number; m03to1: number; gt1: number; total: number }
/** DOM hooks for the exposure module (T11). */
export interface ExposurePanel {
  toggle: HTMLInputElement;
  /** null = unknown / not computed. */
  setCounts(c: ExposureCounts | null, busy: boolean): void;
  /** Compare mode: counts are for the run WITH GSW. */
  setCompare(on: boolean): void;
  setPopulation(text: string): void;
  setNote(text: string): void;
  setDebug(text: string): void;
}
/** DOM hooks for the cross-section profile (T13). */
export interface ProfilePanel {
  btn: HTMLButtonElement;
  hint: HTMLElement;
  drawer: HTMLElement;
  canvas: HTMLCanvasElement;
  datumSelect: HTMLSelectElement;
  datumNote: HTMLElement;
  info: HTMLElement;
  closeBtn: HTMLButtonElement;
}
export interface Layout { cesiumHost: HTMLElement; setAssets(a: Assets): void; rob: RobPanel; gsw: GswPanel; exposure: ExposurePanel; profile: ProfilePanel }

const nf = (v: number, d = 1) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function field(label: string, input: HTMLElement, note?: string, methods?: string): HTMLElement {
  const w = el('label', 'field');
  if (methods) w.dataset.methods = methods;
  w.append(el('span', 'field-label', label), input);
  if (note) w.append(el('span', 'field-note', note));
  return w;
}

function withM(m: string, e: HTMLElement): HTMLElement { e.dataset.methods = m; return e; }

function select<T extends string>(opts: [T, string][], value: T, on: (v: T) => void): HTMLSelectElement {
  const s = el('select');
  for (const [v, t] of opts) { const o = el('option', undefined, t); o.value = v; s.append(o); }
  s.value = value;
  s.addEventListener('change', () => on(s.value as T));
  return s;
}

function num(value: number, on: (v: number) => void, step = 1, min?: number, max?: number): HTMLInputElement {
  const i = el('input');
  i.type = 'number'; i.step = String(step); i.value = String(value);
  if (min !== undefined) i.min = String(min);
  if (max !== undefined) i.max = String(max);
  i.addEventListener('change', () => { const v = Number(i.value); if (Number.isFinite(v)) on(v); });
  return i;
}

export function buildLayout(root: HTMLElement): Layout {
  root.className = 'shell';
  const header = el('header', 'topbar');
  header.append(el('strong', undefined, 'SELARAS 3.3'),
    el('span', 'sub', 'Digital Twin Rob & Giant Sea Wall — Cilincing–Marunda'));
  const dbgBtn = el('button', 'btn small', 'Debug');
  const nav = el('nav', 'topnav');
  for (const [h, t] of [['#/tentang', 'Tentang'], ['#/metode', 'Metode'], ['#/keterbatasan', 'Keterbatasan']] as const) {
    const a = el('a', undefined, t); a.href = h; nav.append(a);
  }
  header.append(nav, dbgBtn);
  const banner = el('div', 'banner', BANNER_TEXT);
  banner.setAttribute('role', 'note');

  const left = el('aside', 'panel left');
  const right = el('aside', 'panel right');
  const center = el('main', 'center');
  const cesiumHost = el('div', 'cesium-host');
  const debug = el('pre', 'debug');
  debug.hidden = true;
  const drawer = el('section', 'profdrawer');
  drawer.hidden = true;
  drawer.dataset.methods = 'zg';
  const dHead = el('div', 'profhead');
  dHead.append(el('strong', undefined, 'Profil melintang Z_g(x,t)'));
  const datumSelect = select<'asli' | 'selaras'>([['asli', 'Datum asli'], ['selaras', 'Datum diselaraskan']], 'asli', () => undefined);
  datumSelect.className = 'profdatum';
  const profClose = el('button', 'btn small', 'Tutup');
  dHead.append(datumSelect, profClose);
  const dBox = el('div', 'profbox');
  const profCanvas = el('canvas');
  dBox.append(profCanvas);
  const datumNote = el('p', 'muted small', '');
  const profInfo = el('p', 'muted small', '');
  drawer.append(dHead, dBox, datumNote, profInfo);
  center.append(cesiumHost, drawer, debug);
  dbgBtn.addEventListener('click', () => { debug.hidden = !debug.hidden; });

  // ---- left: controls ----
  const s0 = store.get();
  left.append(el('h2', undefined, 'Kontrol'));
  const presetRow = el('div', 'btnrow presets');
  for (const pr of DEMO_PRESETS) {
    const b = el('button', 'btn small', pr.label); b.title = pr.desc; b.dataset.preset = pr.id;
    b.addEventListener('click', () => store.set(pr.patch));
    presetRow.append(b);
  }
  left.append(presetRow, el('p', 'muted small', 'Preset hanya mengatur tahun, SSP, persentil, level pasut, dan penurunan tanah (tren); tanpa parameter struktur.'));
  const sspSelect = select<Ssp>([['ssp126', 'SSP1-2.6'], ['ssp245', 'SSP2-4.5'], ['ssp585', 'SSP5-8.5']], s0.ssp, (v) => store.set({ ssp: v }));
  sspSelect.dataset.ctl = 'ssp';
  left.append(withM('wl', field('Skenario SSP', sspSelect)));
  const pctSelect = select<Percentile>([['p17', 'P17'], ['p50', 'P50'], ['p83', 'P83']], s0.percentile, (v) => store.set({ percentile: v }));
  pctSelect.dataset.ctl = 'percentile';
  left.append(withM('wl', field('Persentil SLR', pctSelect)));
  const tideSelect = select<TideLevel>([['LAT', 'LAT'], ['MLLW', 'MLLW'], ['MHWS', 'MHWS'], ['MHHW', 'MHHW'], ['HAT', 'HAT']],
    s0.tide, (v) => store.set({ tide: v }));
  tideSelect.dataset.ctl = 'tide';
  left.append(withM('wl', field('Level pasut', tideSelect)));
  left.append(withM('wl', field('η tambahan (m)', num(s0.eta, (v) => store.set({ eta: v }), 0.05), 'Parameter pengguna; default 0')));
  const tdInput = num(s0.td, (v) => store.set({ td: v }), 1);
  const tdField = field('t_d — epoch DEM (tahun)', tdInput,
    'Parameter pengguna; dem.json tanpa epoch, default t_d = t0 = 2026 (METHODS §2). Dipakai bila epoch kosong.');
  tdField.querySelector('.field-label')!.append(' ', createBadge('Sintetis'));
  tdField.dataset.methods = 'zg';
  left.append(tdField);
  left.append(withM('flood', field('Konektivitas', select<'4' | '8'>([['4', '4 tetangga'], ['8', '8 tetangga']], String(s0.connectivity) as '4' | '8',
    (v) => store.set({ connectivity: v === '4' ? 4 : 8 })))));

  left.append(el('h3', undefined, 'Penurunan tanah'));
  const subSelect = select<SubsidenceScenario>(
    [['trend', 'Tren (laju tetap)'], ['control', 'Pengendalian (peluruhan)'], ['stop', 'Berhenti']],
    s0.subsidence, (v) => store.set({ subsidence: v }));
  subSelect.dataset.ctl = 'subsidence';
  left.append(withM('zg', field('Skenario g(t)', subSelect)));
  const pnote = 'Parameter pengguna — nilai awal hanya placeholder, bukan fakta ilmiah';
  left.append(withM('zg', field('t_p (tahun)', num(s0.t_p, (v) => store.set({ t_p: v })), pnote)));
  left.append(withM('zg', field('τ (tahun)', num(s0.tau, (v) => store.set({ tau: v }), 1, 0), pnote)));
  left.append(withM('zg', field('t_s (tahun)', num(s0.t_s, (v) => store.set({ t_s: v })), pnote)));

  const cmp = el('input'); cmp.type = 'checkbox'; cmp.checked = s0.compare;
  cmp.addEventListener('change', () => store.set({ compare: cmp.checked }));
  const cmpLabel = withM('flood', el('label', 'check')); cmpLabel.append(cmp, el('span', undefined, 'Mode bandingkan'));
  left.append(cmpLabel);

  left.append(el('h3', undefined, 'Struktur (tanggul / GSW)'));
  const drawBtn = el('button', 'btn', 'Gambar ruas');
  const exportBtn = el('button', 'btn small', 'Unduh ruas (GeoJSON)');
  exportBtn.disabled = true;
  const btnRow = withM('crest', el('div', 'btnrow')); btnRow.append(drawBtn, exportBtn);
  const gswHint = el('p', 'muted small', 'Klik titik di globe, klik ganda untuk selesai, Esc untuk batal.');
  const structBox = el('div', 'structs');
  structBox.append(el('p', 'muted', 'Belum ada data struktur.'));
  left.append(btnRow, gswHint, structBox);

  left.append(el('h3', undefined, 'Profil melintang'));
  const profBtn = el('button', 'btn', 'Profil');
  const profHint = el('p', 'muted small', 'Klik "Profil", lalu klik 2 titik di globe (laut ke darat).');
  const profRow = withM('zg', el('div', 'btnrow')); profRow.append(profBtn);
  left.append(profRow, profHint);

  // ---- right: indicators ----
  right.append(el('h2', undefined, 'Indikator'));
  const ind = el('dl', 'ind');
  right.append(ind);
  const robDd: Record<string, HTMLElement> = {};
  const addRow = (key: string, label: string, methods: string | null): HTMLElement => {
    const dt = el('dt', undefined, label); const dd = el('dd', undefined, '—');
    if (methods) { dt.dataset.methods = methods; }
    ind.append(dt, dd); robDd[key] = dd; return dd;
  };
  addRow('year', 'Tahun', null);
  addRow('scen', 'SSP / persentil', 'wl');
  addRow('tide', 'Level pasut', 'wl');
  addRow('wl', 'WL(t)', 'wl');
  addRow('area', 'Luas tergenang', 'flood');
  const areaLbl = ind.lastElementChild!.previousElementSibling as HTMLElement;
  addRow('areabase', 'Luas tergenang tanpa GSW', 'flood');
  const baseLbl = ind.lastElementChild!.previousElementSibling as HTMLElement;
  baseLbl.hidden = true; robDd.areabase.hidden = true;
  addRow('zg', 'Z_g rata-rata sel darat', 'zg');
  addRow('velnd', 'Basah, v nodata', 'zg');
  const zgNote = el('p', 'muted small', 'Z_g rata-rata = rerata Z_g(t) semua sel darat (bukan laut, bukan nodata) di AOI; bukan hanya belakang tanggul. Sel v nodata dihitung v = 0 (penurunan tidak diketahui).');
  zgNote.dataset.methods = 'zg';
  right.append(zgNote);
  right.append(el('h3', undefined, 'Ruas struktur (freeboard)'));
  const gswInd = el('div', 'gswind');
  gswInd.dataset.methods = 'crest';
  gswInd.append(el('p', 'muted small', 'Belum ada ruas aktif.'));
  right.append(gswInd);
  const valNote = el('p', 'muted small', 'Hasil = genangan potensial (bathtub terkoneksi), belum divalidasi terhadap lokasi rob yang dilaporkan.');
  valNote.dataset.methods = 'validation';
  const limNote = el('p', 'muted small', 'Tanpa hujan, banjir sungai, drainase, pompa, gelombang. DEM Sintetis (DTM tanpa ikatan MSL + DEMNAS di luar DKI): tidak layak untuk keputusan rob.');
  limNote.dataset.methods = 'limitations';
  const chartWrap = el('div', 'chartwrap');
  chartWrap.dataset.methods = 'flood';
  const chartTitle = el('h3', undefined, 'Luas tergenang vs tahun (ha)');
  const chartCanvas = el('canvas');
  const chartNote = el('p', 'muted small', '');
  const chartBox = el('div', 'chartbox');
  chartBox.append(chartCanvas);
  chartWrap.append(chartTitle, chartBox, chartNote);
  right.append(chartWrap);
  const legend = el('div', 'legend');
  legend.dataset.methods = 'flood';

  const rob: RobPanel = {
    chartCanvas, chartNote, legend,
    setIndicators(v) {
      robDd.wl.textContent = v.wlM === null ? '—' : `${nf(v.wlM, 2)} m MSL`;
      robDd.area.textContent = v.wetAreaHa === null ? '—' : `${nf(v.wetAreaHa)} ha${v.busy ? ' …' : ''}`;
      const cmpOn = v.compare === true;
      areaLbl.firstChild!.textContent = cmpOn ? 'Luas tergenang dengan GSW' : 'Luas tergenang';
      baseLbl.hidden = !cmpOn; robDd.areabase.hidden = !cmpOn;
      robDd.areabase.textContent = v.wetAreaBaseHa == null ? '—' : `${nf(v.wetAreaBaseHa)} ha`;
      robDd.zg.textContent = v.meanZgM === null ? '—' : `${nf(v.meanZgM, 2)} m`;
      robDd.velnd.textContent = v.wetVelNodataCells === null ? '—'
        : `${v.wetVelNodataCells.toLocaleString('id-ID')} sel (${nf(v.wetVelNodataHa ?? 0)} ha)`;
    },
  };
  // ---- exposure (T11) ----
  const expWrap = el('div', 'expwrap');
  expWrap.dataset.methods = 'exposure';
  const expTitle = el('h3', undefined, 'Keterpaparan bangunan ');
  const expCmp = el('span', undefined, '');
  expTitle.append(expCmp, createBadge('Indikatif'));
  const expToggle = el('input'); expToggle.type = 'checkbox';
  const expToggleLbl = el('label', 'check'); expToggleLbl.append(expToggle, el('span', undefined, 'Tampilkan bangunan terdampak'));
  const expDl = el('dl', 'ind');
  const expDd: Record<string, HTMLElement> = {};
  for (const [k, l] of [['lt03', 'Bangunan < 0,3 m'], ['m03to1', 'Bangunan 0,3 – 1 m'], ['gt1', 'Bangunan > 1 m'], ['total', 'Total tergenang']] as const) {
    const dd = el('dd', undefined, '—'); expDl.append(el('dt', undefined, l), dd); expDd[k] = dd;
  }
  const popP = el('p', 'muted small', 'Data penduduk belum tersedia');
  const expNote = el('p', 'muted small', 'Footprint OSM (Indikatif, kelengkapan bervariasi). Bangunan sisi Bekasi (kel 0) ikut dihitung, tetapi tanpa data penduduk. Bangunan tergenang bila d di centroid > 0 (METHODS §5).');
  const expDebug = el('p', 'muted small mono', '');
  expWrap.append(expTitle, expToggleLbl, expDl, popP, expNote, expDebug);
  right.append(expWrap);
  const exposure: ExposurePanel = {
    toggle: expToggle,
    setCounts(c, busy) {
      for (const k of ['lt03', 'm03to1', 'gt1', 'total'] as const) {
        expDd[k].textContent = c === null ? '—' : `${c[k].toLocaleString('id-ID')} bangunan${busy ? ' …' : ''}`;
      }
    },
    setCompare(on) { expCmp.textContent = on ? '(dengan GSW) ' : ''; },
    setPopulation(t) { popP.textContent = t; },
    setNote(t) { expNote.textContent = t; },
    setDebug(t) { expDebug.textContent = t; },
  };
  // Consolidated legend: status meanings + per-layer status (from datasets.json) + flood depth classes + files.
  const legendBox = el('section', 'legendbox');
  legendBox.append(el('h3', undefined, 'Legenda'));
  const meaning = el('div', 'badge-key');
  for (const st of ['Nyata', 'Indikatif', 'Sintetis'] as const) {
    const row = el('div'); row.append(createBadge(st), ' ', el('span', 'muted', BADGE_HINT[st])); meaning.append(row);
  }
  const layerList = el('ul', 'layers');
  const missing = el('ul', 'missing');
  legendBox.append(meaning, el('h4', undefined, 'Status layer'), layerList, el('h4', undefined, 'Kedalaman genangan'), legend,
    el('h4', undefined, 'Berkas data'), missing);
  right.append(legendBox, valNote, limNote);

  function renderIndicators(s: AppState): void {
    robDd.year.textContent = String(s.year);
    robDd.scen.textContent = `${s.ssp} / ${s.percentile}`;
    robDd.tide.textContent = s.tide;
    for (const k of ['tide', 'ssp', 'percentile', 'subsidence'] as const) {
      const sel = left.querySelector<HTMLSelectElement>(`select[data-ctl="${k}"]`);
      if (sel && sel.value !== s[k]) sel.value = s[k];
    }
  }

  function setAssets(a: Assets): void {
    layerList.replaceChildren();
    for (const l of resolveLayers(a)) {
      const li = el('li'); li.append(el('span', undefined, l.label), createBadge(l.status));
      layerList.append(li);
    }
    missing.replaceChildren();
    const bad = a.records.filter((r) => !r.ok);
    if (!bad.length) missing.append(el('li', 'ok', 'Semua berkas termuat.'));
    for (const r of bad) {
      const optional = r.id === 'structures' || r.id === 'population';
      const li = el('li', optional ? 'muted' : 'warn', optional ? `${r.id}: belum ada (opsional)` : `${r.id}: tidak tersedia`);
      if (r.error) li.title = r.error;
      missing.append(li);
    }
  }
  layerList.append(...resolveLayers(null).map((l) => {
    const li = el('li'); li.append(el('span', undefined, l.label), createBadge(l.status)); return li;
  }));

  // ---- bottom: timeline ----
  const bottom = el('footer', 'timeline');
  const play = el('button', 'btn', 'Putar');
  const slider = el('input'); slider.type = 'range'; slider.min = String(YEAR_MIN); slider.max = String(YEAR_MAX);
  slider.step = '1'; slider.value = String(s0.year);
  const yearLbl = el('span', 'year', String(s0.year));
  slider.addEventListener('input', () => setYear(Number(slider.value)));
  let timer: number | undefined;
  const stop = () => { if (timer !== undefined) { clearInterval(timer); timer = undefined; } play.textContent = 'Putar'; };
  play.addEventListener('click', () => {
    if (timer !== undefined) { stop(); return; }
    if (store.get().year >= YEAR_MAX) setYear(YEAR_MIN);
    play.textContent = 'Jeda';
    timer = window.setInterval(() => {
      const y = store.get().year;
      if (y >= YEAR_MAX) { stop(); return; }
      setYear(y + 1);
    }, 250);
  });
  bottom.append(play, el('span', 'tick', String(YEAR_MIN)), slider, el('span', 'tick', String(YEAR_MAX)), yearLbl);

  root.append(header, banner, left, center, right, bottom);

  // ---- reactive updates ----
  const refresh = (s: AppState) => {
    slider.value = String(s.year);
    yearLbl.textContent = String(s.year);
    debug.textContent = JSON.stringify(s, null, 2);
    renderIndicators(s);
  };
  store.subscribe((s) => refresh(s));
  refresh(store.get());

  return {
    cesiumHost, setAssets, rob, exposure,
    gsw: { structBox, drawBtn, exportBtn, hint: gswHint, indBox: gswInd },
    profile: { btn: profBtn, hint: profHint, drawer, canvas: profCanvas, datumSelect, datumNote, info: profInfo, closeBtn: profClose },
  };
}
