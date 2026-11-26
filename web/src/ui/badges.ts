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
  Sintetis: 'Data buatan untuk uji, bukan pengukuran',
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

const LAYERS: { id: string; label: string; asset: string }[] = [
  { id: 'dem', label: 'DEM (Z_g)', asset: 'dem' },
  { id: 'vel', label: 'Kecepatan vertikal (InSAR)', asset: 'vel' },
  { id: 'sea', label: 'Laut terbuka', asset: 'sea' },
  { id: 'tide', label: 'Pasang surut', asset: 'tide' },
  { id: 'slr', label: 'Kenaikan muka laut (SLR)', asset: 'slr' },
  { id: 'structures', label: 'Tanggul / GSW', asset: 'structures' },
];

const VALID = new Set(['Nyata', 'Indikatif', 'Sintetis']);

/** Resolve per-layer status: datasets.json registry first, then asset's own status, else "Belum ada data". */
export function resolveLayers(assets: Assets | null): LayerInfo[] {
  return LAYERS.map((l) => {
    const rec = assets?.records.find((r) => r.id === l.asset);
    if (!rec || !rec.ok) return { id: l.id, label: l.label, status: 'Belum ada data' as BadgeStatus };
    const reg = assets?.datasets?.find((d) => d.id === l.id)?.status;
    const own = (assets?.grids[l.id]?.header.status ?? (assets as any)?.[l.id]?.status) as string | undefined;
    const feat = l.id === 'structures' ? assets?.structures?.features?.[0]?.properties?.status : undefined;
    const s = [reg, own, feat].find((x) => x && VALID.has(x));
    return { id: l.id, label: l.label, status: (s as BadgeStatus) ?? 'Belum ada data' };
  });
}
