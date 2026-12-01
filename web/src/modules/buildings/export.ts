// Pure builders for the "bangunan terdampak" exports (CSV + GeoJSON). No DOM, no Cesium; the caller downloads the string.
import { csvCell } from '../summary/logic';
import { footprintRing, heightM, HEIGHT_SRC_LABEL, buildingId, type BuildingsGeom } from './geom';

export const FOOTPRINT_ATTRIBUTION = 'Sumber tapak bangunan: Dinas Cipta Karya, Tata Ruang dan Pertanahan DKI Jakarta';
export const CLASS_LABEL = ['kurang dari 0,3 m', '0,3–1 m', 'lebih dari 1 m'] as const;

export interface ScenarioMeta {
  year: number;
  ssp: string;
  percentile: string;
  tideLevel: string;
  /** Tide level above MSL (m); null when tide.json is missing. */
  tideM: number | null;
  eta: number;
  subsidence: string;
  activeStructures: string[];
  generatedAt: string;
  statusFootprint: string;
  statusHeight: string;
  statusFlood: string;
  /** Licence of the footprint dataset (datasets.json buildings_dcktrp.licence). */
  licence: string;
}

export interface AffectedRow {
  /** 0-based row in the building files. */
  i: number;
  kelurahan: string;
  /** height_dm from buildings_attrs.bin; -1 = unknown. */
  heightDm: number;
  /** z0_cm; -32768 = nodata. */
  z0Cm: number;
  /** Depth in cm (> 0 for affected). */
  depthCm: number;
  /** Depth class 0..2. */
  cls: 0 | 1 | 2;
}

const Z0_NODATA = -32768;
const z0M = (cm: number): number | null => (cm === Z0_NODATA ? null : cm / 100);

export function metaLines(m: ScenarioMeta): [string, string][] {
  return [
    ['judul', 'SELARAS 3.3, bangunan terdampak rob'],
    ['tahun', String(m.year)],
    ['SSP', m.ssp],
    ['persentil', m.percentile],
    ['level_pasut', `${m.tideLevel}${m.tideM === null ? '' : ` (${m.tideM.toFixed(2)} m MSL)`}`],
    ['eta_m', String(m.eta)],
    ['skenario_penurunan_tanah', m.subsidence],
    ['struktur_aktif', m.activeStructures.length ? m.activeStructures.join('; ') : 'tidak ada'],
    ['dibuat', m.generatedAt],
    ['status_tapak', m.statusFootprint],
    ['status_tinggi', m.statusHeight],
    ['status_genangan', m.statusFlood],
    ['sumber', FOOTPRINT_ATTRIBUTION],
    ['lisensi', m.licence],
    ['catatan', 'Genangan potensial (bathtub terkoneksi), bukan prakiraan; tinggi bangunan hanya visualisasi.'],
  ];
}

export const CSV_HEAD = ['id', 'baris', 'kelurahan', 'tinggi_m', 'sumber_tinggi', 'z0_m', 'kedalaman_m', 'kelas'] as const;

export function buildingsCsv(g: BuildingsGeom, rows: readonly AffectedRow[], m: ScenarioMeta): string {
  const out: string[] = metaLines(m).map(([k, v]) => `# ${k}: ${v.replace(/[\r\n]+/g, ' ')}`);
  out.push(CSV_HEAD.join(','));
  for (const r of rows) {
    out.push([
      buildingId(g, r.i), r.i + 1, r.kelurahan, heightM(r.heightDm) ?? '', HEIGHT_SRC_LABEL[g.heightSrc[r.i]] ?? '', z0M(r.z0Cm) ?? '',
      r.depthCm / 100, CLASS_LABEL[r.cls],
    ].map((v) => csvCell(v as string | number)).join(','));
  }
  return out.join('\r\n');
}

export function buildingsGeoJSON(g: BuildingsGeom, rows: readonly AffectedRow[], m: ScenarioMeta): string {
  const props = Object.fromEntries(metaLines(m).map(([k, v]) => [k, v]));
  const feats = rows.map((r) => JSON.stringify({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [footprintRing(g, r.i)] },
    properties: {
      id: buildingId(g, r.i), row: r.i + 1, kelurahan: r.kelurahan, height_m: heightM(r.heightDm), height_source: HEIGHT_SRC_LABEL[g.heightSrc[r.i]] ?? null,
      z0_m: z0M(r.z0Cm), depth_m: r.depthCm / 100, class: CLASS_LABEL[r.cls],
    },
  }));
  return `{"type":"FeatureCollection","properties":${JSON.stringify(props)},"features":[${feats.join(',')}]}`;
}

/** Browser download from a string; no dependency. */
export function downloadText(name: string, text: string, type: string, bom = false): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(bom ? ['﻿', text] : [text], { type }));
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Affected (wet, d > 0 at the centroid cell) buildings of one depth raster, in file order. */
export function collectAffected(
  cell: Uint32Array, kel: Uint16Array, kelName: (k: number) => string, z0Cm: Int16Array | null, heightDm: Int16Array | null, depth: Int16Array,
): AffectedRow[] {
  const out: AffectedRow[] = [];
  for (let i = 0; i < cell.length; i++) {
    const d = cell[i] < depth.length ? depth[cell[i]] : 0;
    if (d <= 0) continue;
    out.push({ i, kelurahan: kelName(kel[i]), heightDm: heightDm ? heightDm[i] : -1, z0Cm: z0Cm ? z0Cm[i] : Z0_NODATA, depthCm: d, cls: d < 30 ? 0 : d <= 100 ? 1 : 2 });
  }
  return out;
}
