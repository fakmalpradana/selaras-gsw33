// Exposure module (T11): building counts by depth class (computed in the flood worker), optional population,
// and the LOD1 building layer (modules/buildings) coloured by the same per-building wet class.
import type { Viewer } from 'cesium';
import type { Assets } from '../../core/loader';
import type { ExposurePanel } from '../../ui/layout';
import { createExporter, type Exporter } from '../buildings/actions';
import { parseGeom, type BuildingsGeom } from '../buildings/geom';
import { initLod1, type Lod1Controller } from '../buildings/lod1';
import {
  classifyBuildings, exposedPopulation, parseBuildingsAttrs, parseBuildingsIndex,
  type BuildingsAttrs, type BuildingsData, type BuildingsResult,
} from './logic';

export interface ExposureController {
  /** Building centroid cells to send to the flood worker; null when buildings are unavailable. */
  cells: Uint32Array | null;
  /** Feed a finished flood run (same depth raster the map layer shows). */
  update(depth: Int16Array, res: BuildingsResult | undefined, compare?: boolean): void;
  /** Parsed buildings_index (cell, pop_share, kel) and sidecar attributes; null when unavailable. */
  data: BuildingsData | null;
  attrs: BuildingsAttrs | null;
  /** Footprints, LOD1 layer and exporter; null when the footprint files are unavailable. */
  geom: BuildingsGeom | null;
  lod1: Lod1Controller | null;
  exporter: Exporter | null;
  /** Redraw the points with the active theme's colours. */
  refreshTheme(): void;
}

const nf0 = (v: number) => Math.round(v).toLocaleString('id-ID');

export function initExposure(viewer: Viewer, panel: ExposurePanel, assets: Assets, W: number, H: number): ExposureController {
  const none: ExposureController = { cells: null, update: () => undefined, data: null, attrs: null, geom: null, lod1: null, exporter: null, refreshTheme: () => undefined };
  const ba = assets.buildings;
  if (!ba) { panel.setNote('Data bangunan (buildings_index) tidak tersedia; modul keterpaparan nonaktif.'); panel.toggle.disabled = true; return none; }

  let b: BuildingsData;
  let attrs: BuildingsAttrs | null = null;
  try {
    b = parseBuildingsIndex(ba.indexBuf, ba.index.count);
    // Sidecar attrs (z0_cm, v_mm, area_m2, height_dm) are parsed per the header layout; the depth class itself uses the
    // worker's grid depth at the centroid cell (METHODS §5), so attrs are only kept for debug/inspection.
    if (ba.attrsBuf && ba.index.attrs_sidecar) {
      attrs = parseBuildingsAttrs(ba.attrsBuf, ba.index.attrs_sidecar.fields, ba.index.count);
      (window as any).__buildingsAttrs = attrs;
    }
  } catch (e) {
    panel.setNote(`Data bangunan tidak valid: ${e instanceof Error ? e.message : String(e)}`); panel.toggle.disabled = true; return none;
  }

  const popByKel = new Map<number, number>();
  for (const r of assets.population ?? []) popByKel.set(r.kel_id, r.pop);
  const fracByKel = new Map<number, number>(ba.kel.map((k) => [k.kel_id, k.aoi_area_frac]));
  const havePop = !!assets.population && assets.population.length > 0;
  panel.setPopulation(havePop ? 'Penduduk terpapar: —' : 'Data penduduk belum tersedia');

  // LOD1 3D buildings (replaces the former centroid points); needs the footprint files.
  let geom: BuildingsGeom | null = null;
  let lod1: Lod1Controller | null = null;
  let exporter: Exporter | null = null;
  const kelName = new Map<number, string>(ba.kel.map((k) => [k.kel_id, k.name]));
  kelName.set(0, 'Di luar poligon kelurahan DKI');
  if (assets.buildingsGeom) {
    try {
      const g = assets.buildingsGeom;
      geom = parseGeom(g.header, g.pos, g.idx, g.meta);
      lod1 = initLod1(viewer, panel, geom, b.cell, attrs);
      exporter = createExporter({ assets, geom, data: b, attrs, kelName: (k) => kelName.get(k) ?? `Kelurahan ${k}` });
      panel.exportCsv.addEventListener('click', () => exporter!.csv());
      panel.exportGeo.addEventListener('click', () => exporter!.geojson());
    } catch (e) {
      panel.setNote(`Tapak bangunan tidak valid: ${e instanceof Error ? e.message : String(e)}`); panel.toggle.disabled = true; panel.wetOnly.disabled = true;
    }
  } else { panel.setNote('Berkas tapak bangunan (buildings_geom) tidak tersedia; bangunan LOD1 nonaktif.'); panel.toggle.disabled = true; panel.wetOnly.disabled = true; }
  if (!exporter) { panel.exportCsv.disabled = true; panel.exportGeo.disabled = true; }
  let last: { depth: Int16Array; res: BuildingsResult } | null = null;
  let seq = 0;

  function consistency(): void {
    if (!last) return;
    const { depth, res } = last;
    const wetLod1 = lod1 ? lod1.update(depth) : res.counts.total;
    const re = classifyBuildings(b.cell, depth).counts; // main-thread recount from the same depth raster
    const reBad = re.lt03 !== res.counts.lt03 || re.m03to1 !== res.counts.m03to1 || re.gt1 !== res.counts.gt1 || re.total !== res.counts.total;
    const diff = wetLod1 - res.counts.total;
    // Consistency check (LOD1 wet count = worker count = main-thread recount) is kept for tests / console only.
    (window as any).__exposure = { drawn: wetLod1, workerTotal: res.counts.total, diff, counts: res.counts, recount: re, recountDiff: reBad ? 1 : 0 };
    if (diff !== 0 || reBad) console.error('exposure: LOD1 wet count != worker count', wetLod1, res.counts.total);
  }

  return {
    cells: b.cell, data: b, attrs, geom, lod1, exporter,
    refreshTheme() { lod1?.refreshTheme(); },
    update(depth, res, compare) {
      ++seq;
      panel.setCompare(!!compare);
      if (!res) { panel.setCounts(null, false); return; }
      last = { depth, res };
      panel.setCounts(res.counts, false);
      if (havePop) {
        const p = exposedPopulation(res.wetIdx, b.popShare, b.kel, popByKel, fracByKel);
        panel.setPopulation(`Penduduk terpapar (estimasi dasimetrik): ${nf0(p)} jiwa`);
      }
      (window as any).__exposure = { ...(window as any).__exposure, counts: res.counts, seq };
      consistency();
    },
  };
}
