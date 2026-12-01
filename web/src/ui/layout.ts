// Plain-DOM shell: top bar with the three views (Ringkasan / Peta 3D / Data), prototype strip, and the Peta 3D screen
// (controls | map with papan duga | inspector | timeline). Ringkasan and Data are filled by their own modules.
import { store, setYear, YEAR_MIN, YEAR_MAX, type AppState, type Ssp, type Percentile, type SubsidenceScenario, type TideLevel } from '../state';
import type { Assets } from '../core/loader';
import { createBadge, resolveLayers, BADGE_HINT, type BadgeStatus } from './badges';
import { DEMO_PRESETS } from './presets';
import { el, labelled } from './dom';
import { buildThemeToggle } from './theme';
import { VIEWS, hashOf, initRouter, type ViewId } from './router';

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
  /** "Genangan" layer toggle (checked = flood raster visible). */
  floodToggle: HTMLInputElement;
}
/** DOM hooks the GSW module fills (editor, draw/export/upload buttons, per-segment indicators). */
export interface GswPanel {
  structBox: HTMLElement;
  drawBtn: HTMLButtonElement;
  exportBtn: HTMLButtonElement;
  uploadInput: HTMLInputElement;
  /** "Ruas struktur" layer toggle (walls and lines on the map). */
  wallsToggle: HTMLInputElement;
  hint: HTMLElement;
  indBox: HTMLElement;
  /** Transient message on the map itself (visible even when the control sheet is folded away on phones). */
  toast(text: string): void;
}
export interface ExposureCounts { lt03: number; m03to1: number; gt1: number; total: number }
/** DOM hooks for the exposure module (T11). */
export interface ExposurePanel {
  /** "Bangunan LOD1" layer toggle (3D buildings on the map). */
  toggle: HTMLInputElement;
  /** Sub-option: show only the flooded buildings. */
  wetOnly: HTMLInputElement;
  /** "Unduh bangunan terdampak" buttons (CSV / GeoJSON). */
  exportCsv: HTMLButtonElement;
  exportGeo: HTMLButtonElement;
  /** Short status line of the LOD1 layer (building / zoom hint). */
  setLod1Status(text: string): void;
  /** null = unknown / not computed. */
  setCounts(c: ExposureCounts | null, busy: boolean): void;
  /** Compare mode: counts are for the run WITH GSW. */
  setCompare(on: boolean): void;
  setPopulation(text: string): void;
  setNote(text: string): void;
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
export interface GaugeValues {
  year: number;
  wlM: number | null;
  /** Selected tide level (m), drawn as the dashed tick. */
  tideM: number | null;
  areaHa: number | null;
  /** null = unknown; 'busy' = being computed. */
  range: { p17: number; p83: number } | 'busy' | null;
  overtopped: boolean;
}
export interface LayerToggles {
  vel: HTMLInputElement; aoi: HTMLInputElement;
  /** Show a toggle row only when its renderer works (vel, aoi). */
  reveal(id: 'vel' | 'aoi'): void;
  /** Status badge of the AOI layer, taken from aoi_boundary.geojson properties. */
  setAoiStatus(status: BadgeStatus): void;
  legendHost: HTMLElement;
}
export interface Layout {
  cesiumHost: HTMLElement;
  mapWrap: HTMLElement;
  setAssets(a: Assets): void;
  rob: RobPanel; gsw: GswPanel; exposure: ExposurePanel; profile: ProfilePanel;
  views: Record<ViewId, HTMLElement>;
  gauge: { set(v: GaugeValues): void };
  timeline: { setOvertopYear(y: number | null): void };
  inspector: { box: HTMLElement };
  layers: LayerToggles;
  zoom: { in: HTMLButtonElement; out: HTMLButtonElement; home: HTMLButtonElement };
  /** Open the file chooser for structures.geojson (used by the Ringkasan / Data buttons). */
  openUpload(): void;
  onView(fn: (v: ViewId) => void): void;
  currentView(): ViewId;
}

const nf = (v: number, d = 1) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
const nf0 = (v: number) => Math.round(v).toLocaleString('id-ID');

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

function group(title: string, ...kids: (HTMLElement | null)[]): HTMLElement {
  const g = el('section', 'grp');
  g.append(el('h2', undefined, title));
  for (const k of kids) if (k) g.append(k);
  return g;
}

/** Tag a panel group with the section it belongs to (used by ui/mobile.ts to regroup panels into the dock). */
function sec(g: HTMLElement, id: 'skenario' | 'struktur' | 'lapisan' | 'titik'): HTMLElement { g.dataset.sec = id; return g; }

function details(summary: string, ...kids: HTMLElement[]): HTMLDetailsElement {
  const d = el('details');
  d.append(el('summary', undefined, summary));
  const body = el('div'); body.style.cssText = 'display:flex;flex-direction:column;gap:16px;padding-top:12px';
  body.append(...kids);
  d.append(body);
  return d;
}

const isFormField = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName));

/** Status of a layer id (datasets.json), "Belum ada data" when absent or when its file failed to load. */
export function layerStatus(a: Assets | null, id: string): BadgeStatus {
  if (id === 'buildings' || id === 'buildings_dcktrp') return a?.buildings ? a.buildings.index.status : 'Belum ada data';
  return resolveLayers(a).find((l) => l.id === id)?.status ?? 'Belum ada data';
}

export function buildLayout(root: HTMLElement): Layout {
  root.className = 'shell';

  // ---- top bar ----
  const header = el('header', 'topbar');
  const brand = el('div', 'brand');
  brand.append(el('strong', undefined, 'SELARAS 3.3'), el('span', undefined, 'Rob dan Giant Sea Wall, Cilincing–Marunda'));
  const tabs = el('nav', 'tabs'); tabs.setAttribute('aria-label', 'Tampilan');
  const tabLinks = new Map<ViewId, HTMLAnchorElement>();
  for (const v of VIEWS) { const a = el('a', 'tab', v.label); a.href = hashOf(v.id); tabs.append(a); tabLinks.set(v.id, a); }
  const links = el('nav', 'toplinks'); links.setAttribute('aria-label', 'Dokumentasi');
  for (const [h, t] of [['#/metode', 'Metode'], ['#/keterbatasan', 'Keterbatasan'], ['#/tentang', 'Tentang']] as const) {
    const a = el('a', undefined, t); a.href = h; links.append(a);
  }
  header.append(brand, tabs, el('div', 'topspace'), links, buildThemeToggle());
  const strip = el('div', 'protostrip');
  strip.setAttribute('role', 'note');
  strip.append(el('span', 'tag', 'Prototipe'), el('span', undefined, 'DEM Sintetis, bukan untuk keputusan. Belum terikat ke MSL Jakarta; hasil hanya untuk diskusi koordinasi.'));

  // ---- views ----
  const views = el('div', 'views');
  const vRingkasan = el('main', 'view ringkasan'); vRingkasan.id = 'view-ringkasan';
  const vData = el('main', 'view data'); vData.id = 'view-data';
  const vPeta = el('main', 'view peta'); vPeta.id = 'view-peta';
  views.append(vRingkasan, vPeta, vData);
  root.append(header, strip, views);

  // ================= Peta 3D =================
  const s0 = store.get();
  const ctl = el('aside', 'ctl'); ctl.setAttribute('aria-label', 'Kontrol skenario');
  const insp = el('aside', 'insp'); insp.setAttribute('aria-label', 'Inspektor');
  const mapWrap = el('section', 'mapwrap'); mapWrap.setAttribute('aria-label', 'Peta');
  const cesiumHost = el('div', 'cesium-host');
  mapWrap.append(cesiumHost);

  // -- Skenario --
  const presetRow = el('div', 'btnrow');
  for (const pr of DEMO_PRESETS) {
    const b = el('button', 'btn small', pr.label.replace('Skenario demo', 'Demo')); b.type = 'button';
    b.title = pr.desc; b.dataset.preset = pr.id; b.setAttribute('aria-label', `${pr.label}: ${pr.desc}`);
    b.addEventListener('click', () => store.set(pr.patch));
    presetRow.append(b);
  }
  const sspSelect = select<Ssp>([['ssp245', 'SSP2-4.5 (menengah)'], ['ssp126', 'SSP1-2.6 (rendah)'], ['ssp585', 'SSP5-8.5 (tinggi)']], s0.ssp, (v) => store.set({ ssp: v }));
  sspSelect.dataset.ctl = 'ssp';
  const pctGroup = el('div', 'segctl'); pctGroup.setAttribute('role', 'group'); pctGroup.setAttribute('aria-label', 'Persentil'); pctGroup.dataset.ctl = 'percentile';
  const pctBtns = new Map<Percentile, HTMLButtonElement>();
  for (const p of ['p17', 'p50', 'p83'] as Percentile[]) {
    const b = el('button', 'seg', p); b.type = 'button'; b.dataset.value = p;
    b.addEventListener('click', () => store.set({ percentile: p }));
    pctBtns.set(p, b); pctGroup.append(b);
  }
  const pctField = el('div', 'fld', 'Persentil'); pctField.dataset.methods = 'wl'; pctField.append(pctGroup);
  const tideSelect = select<TideLevel>([['LAT', 'LAT'], ['MLLW', 'MLLW'], ['MHWS', 'MHWS'], ['MHHW', 'MHHW'], ['HAT', 'HAT']], s0.tide, (v) => store.set({ tide: v }));
  tideSelect.dataset.ctl = 'tide';
  const connSel = select<'4' | '8'>([['4', '4 tetangga'], ['8', '8 tetangga']], String(s0.connectivity) as '4' | '8', (v) => store.set({ connectivity: v === '4' ? 4 : 8 }));
  // -- Penurunan tanah --
  const subSelect = select<SubsidenceScenario>([['trend', 'Tren berlanjut'], ['control', 'Pengendalian air tanah'], ['stop', 'Berhenti pada tahun t_s']], s0.subsidence, (v) => store.set({ subsidence: v }));
  subSelect.dataset.ctl = 'subsidence';
  const tdField = labelled('Epoch DEM t_d (tahun)', num(s0.td, (v) => store.set({ td: v }), 1), undefined, 'zg');
  tdField.querySelector('.field-label')!.append(' ', createBadge('Sintetis'));
  ctl.append(sec(group('Skenario', presetRow,
    labelled('Kenaikan muka laut (SSP)', sspSelect, undefined, 'wl'), pctField,
    labelled('Level pasut', tideSelect, undefined, 'wl'),
    labelled('Tambahan muka air ekstrem η (m)', num(s0.eta, (v) => store.set({ eta: v }), 0.05), 'Parameter pengguna; nilai awal 0.', 'wl'),
    labelled('Skenario penurunan tanah', subSelect, undefined, 'zg'),
    details('Parameter lanjutan', labelled('Konektivitas genangan', connSel, undefined, 'flood'), tdField,
      labelled('Awal pengendalian t_p (tahun)', num(s0.t_p, (v) => store.set({ t_p: v })), undefined, 'zg'),
      labelled('Waktu paruh τ (tahun)', num(s0.tau, (v) => store.set({ tau: v }), 1, 0), undefined, 'zg'),
      labelled('Penurunan berhenti t_s (tahun)', num(s0.t_s, (v) => store.set({ t_s: v })), undefined, 'zg'),
      el('p', 'field-note', 'Nilai awal t_d, t_p, τ dan t_s adalah isian pengguna, bukan fakta ilmiah. Ubah sesuai kebijakan yang diuji.'))), 'skenario'));

  // -- Struktur --
  const drawBtn = el('button', 'btn', 'Gambar ruas'); drawBtn.type = 'button';
  const uploadBtn = el('button', 'btn btn-ghost', 'Unggah'); uploadBtn.type = 'button';
  uploadBtn.title = 'Unggah structures.geojson';
  const uploadInput = el('input'); uploadInput.type = 'file'; uploadInput.accept = '.geojson,.json,application/geo+json,application/json';
  uploadInput.hidden = true; uploadInput.setAttribute('aria-label', 'Berkas structures.geojson');
  uploadBtn.addEventListener('click', () => uploadInput.click());
  const exportBtn = el('button', 'btn small', 'Unduh ruas (GeoJSON)'); exportBtn.type = 'button'; exportBtn.disabled = true;
  const gswHint = el('p', 'field-note', 'Klik titik di globe, klik ganda untuk selesai, Esc untuk batal.');
  const structBox = el('div'); structBox.style.cssText = 'display:flex;flex-direction:column;gap:16px';
  const cmp = el('input'); cmp.type = 'checkbox'; cmp.checked = s0.compare;
  cmp.addEventListener('change', () => store.set({ compare: cmp.checked }));
  const cmpLabel = withM('flood', el('label', 'check')); cmpLabel.append(cmp, el('span', undefined, 'Bandingkan tanpa dan dengan GSW'));
  const btnRow = withM('crest', el('div', 'btnrow')); btnRow.append(drawBtn, uploadBtn);
  ctl.append(sec(group('Struktur GSW', btnRow, uploadInput, exportBtn, gswHint, structBox), 'struktur'));
  ctl.append(sec(group('Bandingkan', cmpLabel, el('p', 'field-note', 'Geser pembagi di peta untuk membandingkan genangan tanpa dan dengan struktur GSW.')), 'skenario'));

  // ---- map overlays ----
  // papan duga
  const gauge = el('div', 'ov gauge');
  gauge.setAttribute('role', 'group'); gauge.setAttribute('aria-label', 'Papan duga');
  const gTxt = el('div', 'gauge-txt');
  const gYear = el('span', 'gauge-year', String(s0.year));
  const gWl = el('span'); const gArea = el('span');
  const gWlRow = withM('wl', el('div')); const gAreaRow = withM('flood', el('div'));
  gWlRow.append(gWl); gAreaRow.append(gArea); const gRange = el('span', 'muted small'); const gFlag = el('span', 'gauge-flag');
  gFlag.hidden = true; gFlag.textContent = 'Ruas terlimpas';
  gTxt.append(el('span', 'gauge-lbl', 'Tahun'), gYear, gWlRow, gAreaRow, gRange, gFlag);
  gWlRow.style.marginTop = '8px';
  const SVGNS = 'http://www.w3.org/2000/svg';
  const gSvg = document.createElementNS(SVGNS, 'svg');
  gSvg.setAttribute('width', '44'); gSvg.setAttribute('height', '150'); gSvg.setAttribute('viewBox', '0 0 44 150'); gSvg.setAttribute('role', 'img');
  gSvg.innerHTML = '<rect x="14" y="0" width="16" height="150" rx="3" fill="var(--s1)" stroke="var(--rule)"/>' +
    '<rect class="g-fill" x="14" y="110" width="16" height="0" rx="3" fill="var(--d2)"/>' +
    '<line x1="8" x2="36" y1="110" y2="110" stroke="var(--ink)" stroke-width="1.5"/>' +
    '<text x="44" y="113" font-size="10" fill="var(--muted)" text-anchor="end">0</text>' +
    '<line class="g-tide" x1="10" x2="34" y1="110" y2="110" stroke="var(--muted)" stroke-dasharray="2 2"/>';
  const gFill = gSvg.querySelector<SVGRectElement>('.g-fill')!, gTide = gSvg.querySelector<SVGLineElement>('.g-tide')!;
  gauge.append(gTxt, gSvg);
  const GY = (m: number): number => Math.min(150, Math.max(0, 110 - m * 70));
  const gaugeApi = {
    set(v: GaugeValues): void {
      gYear.textContent = String(v.year);
      gWl.replaceChildren('Muka air ', el('strong', undefined, v.wlM === null ? '…' : `${nf(v.wlM, 2)} m`), ' MSL');
      gArea.replaceChildren('Tergenang ', el('strong', undefined, v.areaHa === null ? '…' : `${nf0(v.areaHa)} ha`));
      gRange.textContent = v.range === 'busy' ? 'p17–p83: menghitung…' : v.range ? `p17–p83: ${nf0(v.range.p17)}–${nf0(v.range.p83)} ha` : 'p17–p83: belum tersedia';
      gauge.classList.toggle('over', v.overtopped);
      gFlag.hidden = !v.overtopped;
      gSvg.setAttribute('aria-label', v.wlM === null ? 'Papan duga' : `Papan duga: muka air ${nf(v.wlM, 2)} m di atas MSL`);
      if (v.wlM !== null) {
        const y = GY(v.wlM);
        gFill.setAttribute('y', String(Math.min(y, 110))); gFill.setAttribute('height', String(Math.abs(110 - y)));
        gFill.setAttribute('fill', v.overtopped ? 'var(--danger)' : 'var(--d2)');
      }
      if (v.tideM !== null) { const ty = String(GY(v.tideM)); gTide.setAttribute('y1', ty); gTide.setAttribute('y2', ty); }
    },
  };
  // legend (depth classes; swatches follow the theme through the same tokens as the canvas)
  const legendOv = el('div', 'ov legendov'); legendOv.dataset.methods = 'flood';
  legendOv.append(el('b', undefined, 'Kedalaman genangan'));
  for (const [v, t] of [['--d1', 'kurang dari 0,3 m'], ['--d2', '0,3–1 m'], ['--d3', 'lebih dari 1 m']] as const) {
    const r = el('span', 'row'); const sw = el('span', 'sw'); sw.style.background = `var(${v})`; r.append(sw, t); legendOv.append(r);
  }
  const bldLegend = el('div'); bldLegend.hidden = true; bldLegend.style.cssText = 'display:flex;flex-direction:column;gap:6px';
  bldLegend.append(el('b', undefined, 'Bangunan LOD1'));
  for (const [bg, t] of [['color-mix(in srgb, var(--s2) 70%, var(--muted))', 'kering'], ['var(--bld-1)', 'tergenang kurang dari 0,3 m'], ['var(--bld-2)', 'tergenang 0,3–1 m'], ['var(--bld-3)', 'tergenang lebih dari 1 m']] as const) {
    const r = el('span', 'row'); const sw = el('span', 'sw'); sw.style.background = bg; r.append(sw, t); bldLegend.append(r);
  }
  bldLegend.append(el('span', 'credit', 'Tapak Nyata; tinggi Indikatif.'));
  const legendStatus = el('span'); legendOv.append(legendStatus, bldLegend);
  const layerLegendHost = el('div'); layerLegendHost.style.cssText = 'display:flex;flex-direction:column;gap:6px';
  legendOv.append(layerLegendHost);
  // zoom
  const zoomBox = el('div', 'ov zoom');
  const mkZ = (label: string, text: string): HTMLButtonElement => { const b = el('button', 'btn btn-icon', text); b.type = 'button'; b.setAttribute('aria-label', label); return b; };
  const zIn = mkZ('Perbesar', '+'), zOut = mkZ('Perkecil', '−'), zHome = mkZ('Kembali ke AOI', '');
  zHome.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 8h12M8 2v12"/><circle cx="8" cy="8" r="4"/></svg>';
  zoomBox.append(zIn, zOut, zHome);
  // profile drawer (Chart.js lives here)
  const drawer = el('section', 'profdrawer'); drawer.hidden = true; drawer.dataset.methods = 'zg'; drawer.setAttribute('aria-label', 'Profil melintang');
  const dHead = el('div', 'profhead');
  dHead.append(el('strong', undefined, 'Profil melintang Z_g(x,t)'));
  const datumSelect = select<'asli' | 'selaras'>([['asli', 'Datum asli'], ['selaras', 'Datum diselaraskan']], 'asli', () => undefined);
  datumSelect.className = 'profdatum'; datumSelect.setAttribute('aria-label', 'Datum profil');
  const profClose = el('button', 'btn small', 'Tutup'); profClose.type = 'button';
  dHead.append(datumSelect, profClose);
  const dBox = el('div', 'profbox'); const profCanvas = el('canvas'); profCanvas.setAttribute('role', 'img'); profCanvas.setAttribute('aria-label', 'Profil melintang tanah dan muka air');
  dBox.append(profCanvas);
  const datumNote = el('p', 'muted small', ''); const profInfo = el('p', 'muted small', '');
  drawer.append(dHead, dBox, datumNote, profInfo);
  new MutationObserver(() => mapWrap.classList.toggle('has-drawer', !drawer.hidden)).observe(drawer, { attributes: true, attributeFilter: ['hidden'] });
  const toastEl = el('div', 'ov maptoast'); toastEl.hidden = true; toastEl.setAttribute('role', 'status');
  let toastTimer: number | undefined;
  const toast = (text: string): void => {
    toastEl.textContent = text; toastEl.hidden = false;
    window.clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { toastEl.hidden = true; }, 5000);
  };
  const credit = el('span', 'credit', 'Tapak bangunan © Dinas CKTRP DKI Jakarta'); legendOv.append(credit);
  mapWrap.append(gauge, zoomBox, legendOv, drawer, toastEl);

  // ---- inspector ----
  const inspBox = el('div', 'readout');
  inspBox.append(el('p', 'field-note', 'Klik peta untuk melihat elevasi tanah Z_g, kedalaman, laju turun dan bangunan di titik itu.'));
  const profBtn = el('button', 'btn btn-ghost', 'Buat profil melintang'); profBtn.type = 'button';
  const profHint = el('p', 'field-note', 'Klik tombol, lalu klik 2 titik di globe (laut ke darat).');
  const profWrap = withM('zg', el('div')); profWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px'; profWrap.append(profBtn, profHint);
  const readGrp = sec(group('Titik yang dipilih', inspBox, profWrap), 'titik');
  (readGrp.firstElementChild as HTMLElement).dataset.methods = 'zg';
  insp.append(readGrp);

  // layers
  const floodToggle = el('input'); floodToggle.type = 'checkbox'; floodToggle.checked = true;
  const buildingsToggle = el('input'); buildingsToggle.type = 'checkbox';
  const velToggle = el('input'); velToggle.type = 'checkbox';
  const aoiToggle = el('input'); aoiToggle.type = 'checkbox'; aoiToggle.checked = true;
  const wetOnlyToggle = el('input'); wetOnlyToggle.type = 'checkbox';
  buildingsToggle.addEventListener('change', () => { bldLegend.hidden = !buildingsToggle.checked; });
  const wallsToggle = el('input'); wallsToggle.type = 'checkbox'; wallsToggle.checked = true;
  const layerRows = new Map<string, { row: HTMLLabelElement; slot: HTMLElement }>();
  const mkLayer = (id: string, text: string, input: HTMLInputElement, hidden = false): HTMLLabelElement => {
    const row = el('label', 'lyr'); row.dataset.layer = id;
    const slot = el('span'); slot.style.marginLeft = 'auto';
    row.append(input, el('span', undefined, text), slot);
    row.hidden = hidden; layerRows.set(id, { row, slot });
    const m = ({ flood: 'flood', buildings: 'exposure', vel: 'zg', aoi: 'limitations', walls: 'crest' } as Record<string, string>)[id];
    if (m) row.dataset.methods = m;
    return row;
  };
  const lod1Sub = el('div', 'lyr-sub');
  const wetOnlyLbl = el('label', 'check'); wetOnlyLbl.append(wetOnlyToggle, el('span', undefined, 'hanya yang tergenang'));
  const lod1Status = el('p', 'field-note', 'Tampil saat kamera lebih rendah dari sekitar 15 km. Tapak Nyata, tinggi Indikatif.');
  lod1Sub.append(wetOnlyLbl, lod1Status);
  const layersGrp = group('Lapisan',
    mkLayer('flood', 'Genangan', floodToggle), mkLayer('buildings', 'Bangunan LOD1', buildingsToggle), lod1Sub,
    mkLayer('vel', 'Laju turun InSAR', velToggle, true), mkLayer('aoi', 'Batas AOI', aoiToggle, true),
    mkLayer('walls', 'Ruas struktur', wallsToggle));
  sec(layersGrp, 'lapisan');
  insp.append(layersGrp);

  // exposure counts
  const expWrap = el('section', 'grp'); expWrap.dataset.methods = 'exposure'; expWrap.dataset.sec = 'titik';
  const expTitle = el('h2', undefined, `Bangunan tergenang, ${s0.year}`);
  const expCmp = el('span');
  const expGrid = el('div', 'cntgrid');
  const expDd: Record<string, HTMLElement> = {};
  const CLS: [keyof ExposureCounts, string, string | null][] = [['lt03', 'kurang dari 0,3 m', '--bld-1'], ['m03to1', '0,3–1 m', '--bld-2'], ['gt1', 'lebih dari 1 m', '--bld-3'], ['total', 'Total', null]];
  for (const [k, l, v] of CLS) {
    const lab = el('span', k === 'total' ? 'k tot' : 'k');
    if (v) { const sw = el('span', 'sw'); sw.style.background = `var(${v})`; lab.append(sw); }
    lab.append(l);
    const dd = el('b', k === 'total' ? 'tot' : undefined, '—'); expGrid.append(lab, dd); expDd[k] = dd;
  }
  const popP = el('p', 'field-note', 'Penduduk terpapar: belum ada data.');
  const expNote = el('p', 'field-note', 'Tapak: Dinas CKTRP DKI Jakarta (Nyata). Tinggi: BHM, lalu OHM, lalu DSM−DTM (Indikatif; hanya visualisasi, tidak masuk hitungan genangan). Bangunan tanpa tinggi tercatat digambar datar. Tergenang bila d di centroid > 0 (METHODS §5).');
  const expBtns = el('div', 'btnrow'); expBtns.dataset.methods = 'exposure'; expBtns.style.flexDirection = 'column'; expBtns.style.alignItems = 'stretch';
  const expCsv = el('button', 'btn small', 'Unduh bangunan terdampak (CSV)'); expCsv.type = 'button';
  const expGeo = el('button', 'btn small', 'Unduh bangunan terdampak (GeoJSON)'); expGeo.type = 'button';
  expBtns.append(expCsv, expGeo);
  expWrap.append(expTitle, expCmp, expGrid, popP, expBtns, expNote);
  expCmp.hidden = true;
  insp.append(expWrap);
  const exposure: ExposurePanel = {
    toggle: buildingsToggle, wetOnly: wetOnlyToggle, exportCsv: expCsv, exportGeo: expGeo,
    setLod1Status(t) { lod1Status.textContent = t; },
    setCounts(c, busy) {
      for (const [k] of CLS) expDd[k].textContent = c === null ? '—' : `${nf0(c[k])}${busy ? ' …' : ''}`;
    },
    setCompare(on) { expCmp.hidden = !on; expCmp.textContent = on ? 'Mode bandingkan: hitungan untuk skenario dengan GSW.' : ''; expCmp.className = 'field-note'; },
    setPopulation(t) { popP.textContent = t.endsWith('.') ? t : `${t}.`; },
    setNote(t) { expNote.textContent = t; },
  };

  // freeboard per segment + technical details
  const gswInd = el('div'); gswInd.dataset.methods = 'crest'; gswInd.style.cssText = 'display:flex;flex-direction:column;gap:10px';
  gswInd.append(el('p', 'field-note', 'Belum ada ruas aktif.'));
  insp.append(sec(group('Freeboard ruas', gswInd), 'struktur'));

  const ind = el('dl', 'dl');
  const robDd: Record<string, HTMLElement> = {};
  const addRow = (key: string, label: string, methods: string | null): HTMLElement => {
    const dt = el('dt', undefined, label); const dd = el('dd', undefined, '—');
    if (methods) dt.dataset.methods = methods;
    ind.append(dt, dd); robDd[key] = dd; return dd;
  };
  addRow('scen', 'SSP / persentil', 'wl'); addRow('tide', 'Level pasut', 'wl'); addRow('wl', 'WL(t)', 'wl');
  addRow('area', 'Luas tergenang', 'flood');
  const areaLbl = ind.lastElementChild!.previousElementSibling as HTMLElement;
  addRow('areabase', 'Luas tanpa GSW', 'flood');
  const baseLbl = ind.lastElementChild!.previousElementSibling as HTMLElement;
  baseLbl.hidden = true; robDd.areabase.hidden = true;
  addRow('zg', 'Z_g rata-rata sel darat', 'zg'); addRow('velnd', 'Basah, v nodata', 'zg');
  const zgNote = el('p', 'field-note', 'Z_g rata-rata = rerata Z_g(t) semua sel darat (bukan laut, bukan nodata) di AOI. Sel v nodata dihitung v = 0 (penurunan tidak diketahui).');
  const valNote = withM('validation', el('p', 'field-note', 'Hasil = genangan potensial (bathtub terkoneksi), belum divalidasi terhadap lokasi rob yang dilaporkan.'));
  const limNote = withM('limitations', el('p', 'field-note', 'Tanpa hujan, banjir sungai, drainase, pompa, gelombang. DEM Sintetis (hanya DTM 1,5 m DKI, tanpa ikatan MSL): tidak layak untuk keputusan rob. Hasil hanya berlaku di dalam batas AOI prototipe.'));
  const layerList = el('ul', 'layers');
  const missing = el('ul', 'missing');
  const badgeKey = el('div'); badgeKey.style.cssText = 'display:flex;flex-direction:column;gap:4px;font-size:12px';
  for (const st of ['Nyata', 'Indikatif', 'Sintetis'] as const) {
    const row = el('div'); row.append(createBadge(st), ' ', el('span', 'muted', BADGE_HINT[st])); badgeKey.append(row);
  }
  const debug = el('pre', 'debug');
  const techDetails = details('Rincian teknis dan status layer', ind, zgNote, valNote, limNote, badgeKey, el('h3', 'small', 'Status layer'), layerList,
    el('h3', 'small', 'Berkas data'), missing, el('h3', 'small', 'Keadaan (debug)'), debug);
  const techGrp = sec(el('section', 'grp'), 'titik'); techGrp.append(techDetails);
  insp.append(techGrp);

  const rob: RobPanel = {
    floodToggle,
    setIndicators(v) {
      robDd.wl.textContent = v.wlM === null ? '—' : `${nf(v.wlM, 2)} m MSL`;
      robDd.area.textContent = v.wetAreaHa === null ? '—' : `${nf(v.wetAreaHa)} ha${v.busy ? ' …' : ''}`;
      const cmpOn = v.compare === true;
      areaLbl.textContent = cmpOn ? 'Luas dengan GSW' : 'Luas tergenang';
      baseLbl.hidden = !cmpOn; robDd.areabase.hidden = !cmpOn;
      robDd.areabase.textContent = v.wetAreaBaseHa == null ? '—' : `${nf(v.wetAreaBaseHa)} ha`;
      robDd.zg.textContent = v.meanZgM === null ? '—' : `${nf(v.meanZgM, 2)} m`;
      robDd.velnd.textContent = v.wetVelNodataCells === null ? '—' : `${v.wetVelNodataCells.toLocaleString('id-ID')} sel (${nf(v.wetVelNodataHa ?? 0)} ha)`;
    },
  };

  function renderLayerLists(a: Assets | null): void {
    layerList.replaceChildren();
    for (const l of resolveLayers(a)) { const li = el('li'); li.append(el('span', undefined, l.label), createBadge(l.status)); layerList.append(li); }
    missing.replaceChildren();
    for (const r of a?.records.filter((x) => !x.ok) ?? []) {
      const optional = r.id === 'structures' || r.id === 'population' || r.id === 'aoi_boundary' || r.id === 'buildings_geom';
      const li = el('li', optional ? 'muted' : 'warn', optional ? `${r.id}: belum ada (opsional)` : `${r.id}: tidak tersedia`);
      if (r.error) li.title = r.error;
      missing.append(li);
    }
    if (a && !missing.children.length) missing.append(el('li', 'ok', 'Semua berkas termuat.'));
  }
  renderLayerLists(null);

  function setAssets(a: Assets): void {
    renderLayerLists(a);
    const chip = (id: string, ds: string): void => { const slot = layerRows.get(id)!.slot; slot.replaceChildren(createBadge(layerStatus(a, ds))); };
    chip('flood', 'dem'); chip('vel', 'vel');
    // Buildings: two badges, footprint and height, from the buildings_geom.json header (fallback: datasets.json status).
    {
      const hdr = a.buildingsGeom?.header;
      const fb = layerStatus(a, 'buildings_dcktrp');
      const mk = (label: string, st: string | undefined): HTMLElement => { const b = createBadge((st as BadgeStatus) ?? fb); b.textContent = `${label} · ${b.textContent}`; return b; };
      const slot = layerRows.get('buildings')!.slot;
      slot.style.cssText = 'margin-left:auto;display:flex;flex-direction:column;align-items:flex-end;gap:2px';
      slot.replaceChildren(mk('Tapak', hdr?.status_footprint), mk('Tinggi', hdr?.status_height));
    }
    if (a.datasets?.some((d) => d.id === 'structures')) chip('walls', 'structures');
    legendStatus.replaceChildren(createBadge(layerStatus(a, 'dem')));
    const tide = a.tide as { levels_m?: Record<string, number> } | undefined;
    if (tide?.levels_m) {
      for (const o of Array.from(tideSelect.options)) {
        const z = tide.levels_m[o.value];
        if (typeof z === 'number') o.textContent = `${o.value} ${z < 0 ? '−' : '+'}${nf(Math.abs(z), 2)} m`;
      }
    }
  }

  // ---- timeline ----
  const bottom = el('footer', 'timeline'); bottom.dataset.methods = 'wl';
  const play = el('button', 'btn btn-primary', 'Putar'); play.type = 'button'; play.setAttribute('aria-pressed', 'false');
  const slider = el('input'); slider.type = 'range'; slider.min = String(YEAR_MIN); slider.max = String(YEAR_MAX);
  slider.step = '1'; slider.value = String(s0.year); slider.setAttribute('aria-label', 'Tahun');
  const ticksRow = el('div', 'tl-ticks');
  const tickBtns = new Map<number, HTMLButtonElement>();
  for (const y of [2026, 2030, 2040, 2050, 2060, 2070, 2080, 2090, 2100]) {
    const b = el('button', 'yr', String(y)); b.type = 'button'; b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => setYear(y));
    tickBtns.set(y, b); ticksRow.append(b);
  }
  const dot = el('span', 'tl-dot'); dot.hidden = true; dot.setAttribute('role', 'img');
  ticksRow.append(dot);
  const tlMain = el('div', 'tl-main'); tlMain.append(slider, ticksRow);
  bottom.append(play, tlMain);
  slider.addEventListener('input', () => setYear(Number(slider.value)));
  // Playback: chained steps. Next year starts only after the flood layer of the current year is shown
  // (rob emits 'selaras:flood-shown') and at least STEP_MS passed; FALLBACK_MS guards a missing event.
  const STEP_MS = 250, FALLBACK_MS = 2500;
  let playing = false;
  let playTimer: number | undefined;
  let onShown: ((e: Event) => void) | null = null;
  const stop = (): void => {
    playing = false;
    window.clearTimeout(playTimer); playTimer = undefined;
    if (onShown) { window.removeEventListener('selaras:flood-shown', onShown); onShown = null; }
    play.setAttribute('aria-pressed', 'false');
  };
  const playStep = (): void => {
    if (!playing) return;
    const y = store.get().year;
    if (y >= YEAR_MAX) { stop(); return; }
    const target = y + 1, t0 = performance.now();
    let shown = false, minElapsed = false;
    const next = (): void => {
      if (!shown || !minElapsed) return;
      if (onShown) { window.removeEventListener('selaras:flood-shown', onShown); onShown = null; }
      window.clearTimeout(playTimer);
      playStep();
    };
    onShown = (e: Event): void => {
      if ((e as CustomEvent<{ year: number }>).detail?.year !== target) return;
      shown = true; next();
    };
    window.addEventListener('selaras:flood-shown', onShown);
    setYear(target);
    playTimer = window.setTimeout(() => { // floor: step time; also fallback if the event never comes
      minElapsed = true;
      if (shown) { next(); return; }
      playTimer = window.setTimeout(() => { shown = true; next(); }, Math.max(0, FALLBACK_MS - (performance.now() - t0)));
    }, STEP_MS);
  };
  play.addEventListener('click', () => {
    if (playing) { stop(); return; }
    if (store.get().year >= YEAR_MAX) setYear(YEAR_MIN);
    playing = true;
    play.setAttribute('aria-pressed', 'true');
    playStep();
  });
  const timelineApi = {
    setOvertopYear(y: number | null): void {
      dot.hidden = y === null;
      if (y === null) return;
      const f = (y - YEAR_MIN) / (YEAR_MAX - YEAR_MIN);
      dot.style.left = `calc(16px + (100% - 32px) * ${f})`;
      dot.setAttribute('aria-label', `Tahun pertama ruas terlimpas: ${y}`);
      dot.title = `Ruas GSW pertama terlimpas pada ${y}`;
    },
  };
  // keyboard: arrows +-1, PageUp/PageDown +-10 (on the slider, or anywhere on the Peta view outside form fields)
  document.addEventListener('keydown', (e) => {
    if (current !== 'peta' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (document.querySelector('.mt-overlay:not([hidden])')) return;
    const onSlider = e.target === slider;
    if (!onSlider && (isFormField(e.target) || (e.target instanceof HTMLElement && /^(BUTTON|A|SUMMARY)$/.test(e.target.tagName)))) return;
    const y = store.get().year;
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1
      : e.key === 'PageUp' ? 10 : e.key === 'PageDown' ? -10 : 0;
    if (!step) return;
    if (onSlider && Math.abs(step) === 1) return; // native range handling already moves by one
    e.preventDefault();
    setYear(y + step);
  });

  const refresh = (s: AppState): void => {
    slider.value = String(s.year);
    slider.setAttribute('aria-valuetext', `Tahun ${s.year}`);
    for (const [y, b] of tickBtns) b.setAttribute('aria-pressed', String(y === s.year));
    expTitle.textContent = `Bangunan tergenang, ${s.year}`;
    debug.textContent = JSON.stringify(s, null, 2);
    robDd.scen.textContent = `${s.ssp} / ${s.percentile}`;
    robDd.tide.textContent = s.tide;
    for (const k of ['tide', 'ssp', 'subsidence'] as const) {
      const sel = ctl.querySelector<HTMLSelectElement>(`select[data-ctl="${k}"]`);
      if (sel && sel.value !== s[k]) sel.value = s[k];
    }
    for (const [p, b] of pctBtns) b.setAttribute('aria-pressed', String(p === s.percentile));
    cmp.checked = s.compare;
  };
  store.subscribe((s) => refresh(s));
  refresh(s0);

  const petaView = el('div', 'petagrid');
  petaView.append(ctl, mapWrap, insp, bottom);
  vPeta.append(petaView);

  // ---- routing ----
  let current: ViewId = 'ringkasan';
  const viewEls: Record<ViewId, HTMLElement> = { ringkasan: vRingkasan, peta: vPeta, data: vData };
  const listeners: ((v: ViewId) => void)[] = [];
  initRouter((v) => {
    current = v;
    for (const id of Object.keys(viewEls) as ViewId[]) viewEls[id].hidden = id !== v;
    for (const [id, a] of tabLinks) { if (id === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    document.title = `SELARAS 3.3 — ${VIEWS.find((x) => x.id === v)!.label}`;
    if (v !== 'peta') stop();
    listeners.forEach((fn) => fn(v));
  });

  return {
    cesiumHost, mapWrap, setAssets, rob, exposure,
    gsw: { structBox, drawBtn, exportBtn, uploadInput, wallsToggle, hint: gswHint, indBox: gswInd, toast },
    profile: { btn: profBtn, hint: profHint, drawer, canvas: profCanvas, datumSelect, datumNote, info: profInfo, closeBtn: profClose },
    views: viewEls,
    gauge: gaugeApi, timeline: timelineApi, inspector: { box: inspBox },
    layers: {
      vel: velToggle, aoi: aoiToggle, legendHost: layerLegendHost,
      reveal(id) { layerRows.get(id)!.row.hidden = false; },
      setAoiStatus(st) { layerRows.get('aoi')!.slot.replaceChildren(createBadge(st)); },
    },
    zoom: { in: zIn, out: zOut, home: zHome },
    openUpload: () => uploadInput.click(),
    onView: (fn) => { listeners.push(fn); fn(current); },
    currentView: () => current,
  };
}
