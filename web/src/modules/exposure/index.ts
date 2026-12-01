// Exposure module (T11): building counts by depth class (computed in the flood worker), optional population,
// and a light Cesium PointPrimitiveCollection of WET building centroids (no 3D Tiles exist; no tiler).
import { Cartesian3, Color, PointPrimitiveCollection, type Viewer } from 'cesium';
import { AOI } from '../../core/aoi';
import type { Assets } from '../../core/loader';
import type { ExposurePanel } from '../../ui/layout';
import { themeColors } from '../../ui/theme';
import {
  cellCentreLonLat, classifyBuildings, depthClassOf, exposedPopulation, parseBuildingsAttrs, parseBuildingsIndex,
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
  /** Redraw the points with the active theme's colours. */
  refreshTheme(): void;
}

// Presentation colours for the three §5 classes: theme tokens --bld-1..3 (distinct from the blue flood raster so points stay visible).
const classColors = (): Color[] => themeColors().bld.map((c) => Color.fromCssColorString(c || '#ffffff'));
const nf0 = (v: number) => Math.round(v).toLocaleString('id-ID');

export function initExposure(viewer: Viewer, panel: ExposurePanel, assets: Assets, W: number, H: number): ExposureController {
  const none: ExposureController = { cells: null, update: () => undefined, data: null, attrs: null, refreshTheme: () => undefined };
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

  const points = viewer.scene.primitives.add(new PointPrimitiveCollection());
  let last: { depth: Int16Array; res: BuildingsResult } | null = null;
  let seq = 0;

  function redraw(): void {
    points.removeAll();
    if (!panel.toggle.checked || !last) {
      panel.setDebug(panel.toggle.checked ? '' : 'Titik bangunan tidak digambar (toggle mati).');
      return;
    }
    const { depth, res } = last;
    const colors = classColors();
    const outline = Color.fromCssColorString(themeColors().surface0 || '#ffffff');
    for (let j = 0; j < res.wetIdx.length; j++) {
      const i = res.wetIdx[j];
      const c = b.cell[i];
      const [lon, lat] = cellCentreLonLat(c, AOI, W, H);
      points.add({ position: Cartesian3.fromDegrees(lon, lat, 0), pixelSize: 4, color: colors[depthClassOf(depth[c])], outlineColor: outline, outlineWidth: 1 });
    }
    const drawn = points.length;
    const diff = drawn - res.counts.total;
    const re = classifyBuildings(b.cell, depth).counts; // main-thread recount from the same depth raster
    const reDiff = re.lt03 - res.counts.lt03 + re.m03to1 - res.counts.m03to1 + re.gt1 - res.counts.gt1 + re.total - res.counts.total;
    const reBad = re.lt03 !== res.counts.lt03 || re.m03to1 !== res.counts.m03to1 || re.gt1 !== res.counts.gt1 || re.total !== res.counts.total;
    panel.setDebug(`Uji konsistensi: titik tergambar ${drawn} = hitungan worker ${res.counts.total} (selisih ${diff}); hitung ulang di thread utama ${re.total} (${reBad ? 'BEDA' : 'selisih 0'}).`);
    (window as any).__exposure = { drawn, workerTotal: res.counts.total, diff, counts: res.counts, recount: re, recountDiff: reBad ? reDiff || 1 : 0 };
    if (diff !== 0 || reBad) console.error('exposure: drawn points != worker count', drawn, res.counts.total);
  }

  panel.toggle.addEventListener('change', redraw);

  return {
    cells: b.cell, data: b, attrs,
    refreshTheme: redraw,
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
      redraw();
    },
  };
}
