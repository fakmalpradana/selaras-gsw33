// "Tentang" page (#/tentang): purpose, data sources with status (from datasets.json), links to #/metode and #/keterbatasan.
import type { DatasetEntry } from '../core/loader';
import { escapeHtml } from '../modules/methods/render';
import { BADGE_CLASS, BADGE_HINT, type BadgeStatus } from './badges';

export const BANNER_TEXT = 'Prototipe — DEM Sintetis, bukan untuk keputusan';
export const CORE_QUESTION = 'Dengan tinggi dan jadwal pembangunan tertentu, sampai tahun berapa GSW 3.3 melindungi Cilincing–Marunda, dan siapa yang tetap tergenang?';

export const COPYRIGHT = 'Copyright © GeoAIT';
export const AUTHORS = [
  'Ir. Ruli Andaru, S.T, M.Eng, Ph.D, IPU',
  'Fairuz Akmal Pradana, S.T',
  'Hyatma Adikara Ajrin, S.T',
];

const none = '<span class="mt-nodoi">tidak tercatat</span>';
const cell = (v: unknown): string => (v === null || v === undefined || v === '' ? none : escapeHtml(String(v)));

function link(url: string | null): string {
  if (!url) return none;
  const safe = /^https?:\/\//.test(url) ? escapeHtml(url) : null;
  return safe ? `<a href="${safe}" target="_blank" rel="noopener noreferrer">${safe}</a>` : cell(url);
}

/** Footprint attribution line, owner taken from the datasets registry (buildings_dcktrp). */
export function bldCredit(datasets: DatasetEntry[] | undefined): string {
  const o = datasets?.find((d) => d.id === 'buildings_dcktrp')?.owner;
  return `Tapak bangunan © Dinas CKTRP DKI Jakarta (${o ?? 'Dinas Cipta Karya, Tata Ruang dan Pertanahan DKI Jakarta'}). Tinggi bangunan (BHM/OHM/DSM−DTM) berstatus Indikatif dan hanya untuk visualisasi.`;
}

export function renderAbout(datasets: DatasetEntry[] | undefined): string {
  const rows = (datasets ?? []).map((d) => {
    const st = d.status as BadgeStatus;
    return `<tr><td><strong>${escapeHtml(d.title)}</strong><br><span class="mt-src">${escapeHtml(d.id)}</span></td>` +
      `<td><span class="badge ${BADGE_CLASS[st] ?? ''}" title="${escapeHtml(BADGE_HINT[st] ?? '')}">${escapeHtml(d.status)}</span></td>` +
      `<td>${cell(d.owner)}</td><td>${link(d.source_url)}</td>` +
      `<td>${cell(d.crs)}<br>${cell(d.vertical_datum)}<br>${cell(d.epoch)}</td><td>${cell(d.resolution)}</td><td>${cell(d.licence)}</td></tr>`;
  }).join('');
  const table = datasets
    ? `<table class="mt-params"><thead><tr><th>Layer</th><th>Status</th><th>Pemilik</th><th>Sumber</th><th>CRS / datum vertikal / epoch</th><th>Resolusi</th><th>Lisensi</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="mt-nodoi">datasets.json tidak termuat; daftar sumber data tidak tersedia.</p>';
  return `<section class="mt-section"><div class="ab-banner">${escapeHtml(BANNER_TEXT)}</div>` +
    '<h2>Tentang SELARAS 3.3</h2>' +
    '<p>Prototipe interaktif Digital Twin rob dan Giant Sea Wall (Sub-segmen 3.3) untuk rapat koordinasi BOPPJ.</p>' +
    '<h3>Pertanyaan inti</h3>' +
    `<p><em>${escapeHtml(CORE_QUESTION)}</em></p>` +
    '<h3>Cara membaca hasil</h3>' +
    '<p>Hasil adalah genangan potensial (bathtub terkoneksi) dari muka air rencana dan elevasi darat yang turun terhadap waktu. ' +
    'Tinggi tanggul dan jadwal pembangunan GSW adalah masukan pengguna; aplikasi tidak memuat angka desain resmi.</p>' +
    '<h3>Arti status layer</h3><ul>' +
    (['Nyata', 'Indikatif', 'Sintetis'] as const).map((s) => `<li><span class="badge ${BADGE_CLASS[s]}">${s}</span> ${escapeHtml(BADGE_HINT[s])}</li>`).join('') +
    '</ul>' +
    '<h3>Sumber data</h3>' + table +
    `<p class="muted small">${escapeHtml(bldCredit(datasets))}</p>` +
    '<h3>Disusun oleh</h3><ol>' + AUTHORS.map((a) => `<li>${escapeHtml(a)}</li>`).join('') + '</ol>' +
    `<p class="muted small">${escapeHtml(COPYRIGHT)}</p>` +
    '<h3>Selengkapnya</h3>' +
    '<p><a href="#/metode">Metode (persamaan, parameter, referensi)</a> · <a href="#/keterbatasan">Keterbatasan</a></p></section>';
}

let overlay: HTMLElement | null = null;
let datasets: DatasetEntry[] | undefined;
let returnHash = '';

function ensure(): HTMLElement {
  if (overlay && overlay.isConnected) return overlay;
  overlay = document.createElement('div');
  overlay.className = 'mt-overlay mt-full';
  overlay.hidden = true;
  overlay.innerHTML = '<div class="mt-backdrop"></div><aside class="mt-drawer" role="dialog" aria-modal="true" aria-label="Tentang">' +
    '<header><button type="button" class="mt-close" aria-label="Tutup">Tutup ×</button></header><div class="mt-body"></div></aside>';
  const close = () => {
    if (location.hash === '#/tentang') history.replaceState(null, '', returnHash || location.pathname + location.search);
    overlay!.hidden = true;
  };
  overlay.querySelector('.mt-backdrop')!.addEventListener('click', close);
  overlay.querySelector('.mt-close')!.addEventListener('click', close);
  document.body.appendChild(overlay);
  return overlay;
}

function route(): void {
  if (location.hash === '#/tentang') {
    const o = ensure();
    o.querySelector('.mt-body')!.innerHTML = renderAbout(datasets);
    o.hidden = false;
  } else if (overlay) overlay.hidden = true;
}

export function initAbout(reg: DatasetEntry[] | undefined): void {
  datasets = reg;
  if (location.hash !== '#/tentang') returnHash = location.hash;
  window.addEventListener('hashchange', () => { if (location.hash !== '#/tentang') returnHash = location.hash; route(); });
  route();
}
