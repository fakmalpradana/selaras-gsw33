// Export actions for affected buildings (shared by the Peta exposure panel and the Data tab).
import type { Assets } from '../../core/loader';
import { store } from '../../state';
import { layerStatus } from '../../ui/layout';
import type { BuildingsAttrs, BuildingsData } from '../exposure/logic';
import { registry } from '../gsw/registry';
import { isComplete } from '../gsw/logic';
import { mapResults } from '../rob/results';
import { SSP_LABEL, SUBSIDENCE_LABEL } from '../summary/logic';
import { buildingsCsv, buildingsGeoJSON, collectAffected, downloadText, type AffectedRow, type ScenarioMeta } from './export';
import type { BuildingsGeom } from './geom';

export interface Exporter {
  rows(): AffectedRow[];
  meta(): ScenarioMeta;
  csv(): void;
  geojson(): void;
  /** Number of affected buildings in the current map result (null before the first run). */
  count(): number | null;
}

export function createExporter(a: { assets: Assets; geom: BuildingsGeom; data: BuildingsData; attrs: BuildingsAttrs | null; kelName: (k: number) => string }): Exporter {
  const tide = a.assets.tide as { levels_m?: Record<string, number> } | undefined;
  const rows = (): AffectedRow[] => {
    const mr = mapResults.get();
    return mr ? collectAffected(a.data.cell, a.data.kel, a.kelName, a.attrs?.z0Cm ?? null, a.attrs?.heightDm ?? null, mr.depth) : [];
  };
  const meta = (): ScenarioMeta => {
    const s = store.get();
    const mr = mapResults.get();
    return {
      year: mr?.year ?? s.year, ssp: SSP_LABEL[s.ssp] ?? s.ssp, percentile: s.percentile, tideLevel: s.tide,
      tideM: tide?.levels_m?.[s.tide] ?? null, eta: s.eta, subsidence: SUBSIDENCE_LABEL[s.subsidence] ?? s.subsidence,
      activeStructures: registry.all().filter((x) => { const st = s.structures[x.id]; return !!st && isComplete(st); }).map((x) => x.id),
      generatedAt: new Date().toISOString(),
      statusFootprint: a.geom.header.status_footprint ?? layerStatus(a.assets, 'buildings_dcktrp'), statusHeight: a.geom.header.status_height ?? layerStatus(a.assets, 'buildings_dcktrp'),
      statusFlood: layerStatus(a.assets, 'dem'), licence: a.assets.datasets?.find((d) => d.id === 'buildings_dcktrp')?.licence ?? 'belum dikonfirmasi',
    };
  };
  const stamp = (): string => `${mapResults.get()?.year ?? store.get().year}`;
  return {
    rows, meta, count: () => (mapResults.get() ? rows().length : null),
    csv: () => downloadText(`selaras_bangunan_terdampak_${stamp()}.csv`, buildingsCsv(a.geom, rows(), meta()), 'text/csv;charset=utf-8', true),
    geojson: () => downloadText(`selaras_bangunan_terdampak_${stamp()}.geojson`, buildingsGeoJSON(a.geom, rows(), meta()), 'application/geo+json'),
  };
}
