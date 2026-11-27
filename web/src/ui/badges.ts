// Status badges per layer: Nyata / Indikatif / Sintetis, plus "Belum ada data" when asset is missing.
import type { Assets } from '../core/loader';

export type BadgeStatus = 'Nyata' | 'Indikatif' | 'Sintetis' | 'Belum ada data';

export const BADGE_CLASS: Record<BadgeStatus, string> = {
  Nyata: 'badge-nyata',
  Indikatif: 'badge-indikatif',
  Sintetis: 'badge-sintetis',
  'Belum ada data': 'badge-none',
};

export const BADGE_HINT: Record<BadgeStatus, string> = {
  Nyata: 'Data terukur / sumber resmi',
  Indikatif: 'Turunan atau perkiraan; gunakan dengan hati-hati',
  Sintetis: 'Belum terverifikasi (asumsi, tanpa ikatan datum, atau digambar pengguna); bukan untuk keputusan',
  'Belum ada data': 'Berkas data belum tersedia',
};

export function createBadge(status: BadgeStatus): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = `badge ${BADGE_CLASS[status]}`;
  el.textContent = status;
  el.title = BADGE_HINT[status];
  return el;
}

export interface LayerInfo { id: string; label: string; status: BadgeStatus }

const VALID = new Set(['Nyata', 'Indikatif', 'Sintetis']);
const FALLBACK_STRUCTURES: LayerInfo = { id: 'structures', label: 'Tanggul / GSW (trase)', status: 'Belum ada data' };

/**
 * Per-layer status, driven by datasets.json. Without a registry every layer is "Belum ada data".
 * A layer whose asset failed to load (record ok=false) is also "Belum ada data" regardless of the registry.
 */
export function resolveLayers(assets: Assets | null): LayerInfo[] {
  const reg = assets?.datasets;
  if (!reg) return [FALLBACK_STRUCTURES, ...['dem', 'vel', 'sea', 'tide', 'slr'].map((id) => ({ id, label: id, status: 'Belum ada data' as BadgeStatus }))];
  const out: LayerInfo[] = reg.map((d) => {
    const rec = assets?.records.find((r) => r.id === d.id);
    const ok = !rec || rec.ok;
    return { id: d.id, label: d.title, status: ok && VALID.has(d.status) ? d.status : 'Belum ada data' };
  });
  if (!reg.some((d) => d.id === 'structures')) out.push(FALLBACK_STRUCTURES);
  return out;
}
