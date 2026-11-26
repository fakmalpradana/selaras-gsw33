// Plain-DOM layout: left control panel, centre Cesium host, right indicators, bottom timeline, debug panel.
import { store, setYear, setStructure, YEAR_MIN, YEAR_MAX, type AppState, type Ssp, type Percentile,
  type SubsidenceScenario, type TideLevel } from '../state';
import type { Assets } from '../core/loader';
import { createBadge, resolveLayers } from './badges';

export interface Layout { cesiumHost: HTMLElement; setAssets(a: Assets): void }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function field(label: string, input: HTMLElement, note?: string): HTMLElement {
  const w = el('label', 'field');
  w.append(el('span', 'field-label', label), input);
  if (note) w.append(el('span', 'field-note', note));
  return w;
}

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
  header.append(dbgBtn);

  const left = el('aside', 'panel left');
  const right = el('aside', 'panel right');
  const center = el('main', 'center');
  const cesiumHost = el('div', 'cesium-host');
  const debug = el('pre', 'debug');
  debug.hidden = true;
  center.append(cesiumHost, debug);
  dbgBtn.addEventListener('click', () => { debug.hidden = !debug.hidden; });

  // ---- left: controls ----
  const s0 = store.get();
  left.append(el('h2', undefined, 'Kontrol'));
  left.append(field('Skenario SSP', select<Ssp>([['ssp126', 'SSP1-2.6'], ['ssp245', 'SSP2-4.5'], ['ssp585', 'SSP5-8.5']],
    s0.ssp, (v) => store.set({ ssp: v }))));
  left.append(field('Persentil SLR', select<Percentile>([['p17', 'P17'], ['p50', 'P50'], ['p83', 'P83']],
    s0.percentile, (v) => store.set({ percentile: v }))));
  left.append(field('Level pasut', select<TideLevel>([['MHHW', 'MHHW'], ['MHWS', 'MHWS'], ['HAT', 'HAT']],
    s0.tide, (v) => store.set({ tide: v }))));
  left.append(field('η tambahan (m)', num(s0.eta, (v) => store.set({ eta: v }), 0.05), 'Parameter pengguna; default 0'));
  left.append(field('Konektivitas', select<'4' | '8'>([['4', '4 tetangga'], ['8', '8 tetangga']], String(s0.connectivity) as '4' | '8',
    (v) => store.set({ connectivity: v === '4' ? 4 : 8 }))));

  left.append(el('h3', undefined, 'Penurunan tanah'));
  left.append(field('Skenario g(t)', select<SubsidenceScenario>(
    [['trend', 'Tren (laju tetap)'], ['control', 'Pengendalian (peluruhan)'], ['stop', 'Berhenti']],
    s0.subsidence, (v) => store.set({ subsidence: v }))));
  const pnote = 'Parameter pengguna — nilai awal hanya placeholder, bukan fakta ilmiah';
  left.append(field('t_p (tahun)', num(s0.t_p, (v) => store.set({ t_p: v })), pnote));
  left.append(field('τ (tahun)', num(s0.tau, (v) => store.set({ tau: v }), 1, 0), pnote));
  left.append(field('t_s (tahun)', num(s0.t_s, (v) => store.set({ t_s: v })), pnote));

  const cmp = el('input'); cmp.type = 'checkbox'; cmp.checked = s0.compare;
  cmp.addEventListener('change', () => store.set({ compare: cmp.checked }));
  const cmpLabel = el('label', 'check'); cmpLabel.append(cmp, el('span', undefined, 'Mode bandingkan'));
  left.append(cmpLabel);

  left.append(el('h3', undefined, 'Struktur (tanggul / GSW)'));
  const structBox = el('div', 'structs');
  structBox.append(el('p', 'muted', 'Belum ada data struktur.'));
  left.append(structBox);

  function renderStructures(): void {
    const ids = Object.keys(store.get().structures);
    structBox.replaceChildren();
    if (!ids.length) { structBox.append(el('p', 'muted', 'Belum ada data struktur.')); return; }
    for (const id of ids) {
      const st = store.get().structures[id];
      const row = el('div', 'struct');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = st.active;
      cb.addEventListener('change', () => setStructure(id, { active: cb.checked }));
      const lab = el('label', 'check'); lab.append(cb, el('span', undefined, id));
      row.append(lab);
      const crest = num(st.crest0_m ?? 0, (v) => setStructure(id, { crest0_m: v }), 0.1);
      if (st.crest0_m === null) { crest.value = ''; crest.placeholder = 'wajib diisi'; }
      row.append(field('Tinggi puncak (m)', crest, st.crest0_m === null ? 'Wajib diisi pengguna' : undefined));
      structBox.append(row);
    }
  }
  renderStructures();
  let lastStructKeys = '';

  // ---- right: indicators ----
  right.append(el('h2', undefined, 'Indikator'));
  const ind = el('dl', 'ind');
  right.append(ind);
  right.append(el('h3', undefined, 'Status layer'));
  const layerList = el('ul', 'layers');
  right.append(layerList);
  right.append(el('h3', undefined, 'Berkas data'));
  const missing = el('ul', 'missing');
  right.append(missing);

  function renderIndicators(s: AppState): void {
    ind.replaceChildren();
    const rows: [string, string][] = [
      ['Tahun', String(s.year)], ['SSP / persentil', `${s.ssp} / ${s.percentile}`], ['Level pasut', s.tide],
      ['Luas tergenang', 'Belum dihitung (mesin genangan: T08)'],
    ];
    for (const [k, v] of rows) { ind.append(el('dt', undefined, k), el('dd', undefined, v)); }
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
      const li = el('li', 'warn', `${r.id}: tidak tersedia`);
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

  root.append(header, left, center, right, bottom);

  // ---- reactive updates ----
  const refresh = (s: AppState) => {
    slider.value = String(s.year);
    yearLbl.textContent = String(s.year);
    debug.textContent = JSON.stringify(s, null, 2);
    renderIndicators(s);
    const keys = Object.keys(s.structures).join('|');
    if (keys !== lastStructKeys) { lastStructKeys = keys; renderStructures(); }
  };
  store.subscribe((s) => refresh(s));
  refresh(store.get());

  return { cesiumHost, setAssets };
}
