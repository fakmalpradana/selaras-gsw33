// Map inspector: click the map -> readout of the cell (Z_g(t), depth, v, DEM source, statuses) for the year shown.
import { Cartesian3, Cartographic, Color, Math as CMath, ScreenSpaceEventHandler, ScreenSpaceEventType, type Entity, type Viewer } from 'cesium';
import { GRID } from '../../core/aoi';
import type { Assets } from '../../core/loader';
import { createBadge, type BadgeStatus } from '../../ui/badges';
import { el } from '../../ui/dom';
import { mapMode } from '../../ui/mode';
import { themeColors } from '../../ui/theme';
import { layerStatus } from '../../ui/layout';
import type { LonLat } from '../gsw/logic';
import { mapResults } from '../rob/results';
import { readCell, type CellReadout } from './logic';
import { buildingId, HEIGHT_SRC_LABEL, heightM } from '../buildings/geom';
import type { ExposureController } from '../exposure';
import { depthClassOf } from '../exposure/logic';

const CLS_TXT = ['kurang dari 0,3 m', '0,3–1 m', 'lebih dari 1 m'];

const nf = (v: number, d = 2) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

export function initInspector(viewer: Viewer, box: HTMLElement, assets: Assets, exposure?: ExposureController): { refreshTheme(): void; showBuilding(i: number): void } {
  const dem = assets.grids.dem, vel = assets.grids.vel, sea = assets.grids.sea;
  if (!dem || !vel || !sea) return { refreshTheme() { /* no data */ }, showBuilding() { /* no data */ } };
  const { width: W, height: H } = dem.header;
  const grids = { dem: dem.data as Int16Array, vel: vel.data as Int16Array, sea: sea.data as Uint8Array, demSource: assets.grids.dem_source?.data as Uint8Array | undefined };
  const stDem = layerStatus(assets, 'dem') as BadgeStatus, stVel = layerStatus(assets, 'vel') as BadgeStatus;
  let picked: LonLat | null = null;
  let pickedB: number | null = null; // building index (LOD1 pick); takes precedence over a ground cell
  const kelName = new Map<number, string>((assets.buildings?.kel ?? []).map((k) => [k.kel_id, k.name]));
  let marker: Entity | null = null;

  function row(dl: HTMLElement, k: string, v: string | HTMLElement, badge?: BadgeStatus): void {
    const dd = el('dd'); dd.append(v);
    if (badge) dd.append(' ', createBadge(badge));
    dl.append(el('dt', undefined, k), dd);
  }

  function renderBuilding(i: number): void {
    const g = exposure!.geom!, at = exposure!.attrs, d = exposure!.data!;
    const mr = mapResults.get();
    const dl = el('dl', 'dl');
    const stFoot = (g.header.status_footprint ?? layerStatus(assets, 'buildings_dcktrp')) as BadgeStatus;
    const stHgt = (g.header.status_height ?? layerStatus(assets, 'buildings_dcktrp')) as BadgeStatus;
    row(dl, 'Bangunan', buildingId(g, i), stFoot);
    const hm = at ? heightM(at.heightDm[i]) : null;
    row(dl, 'Tinggi', hm === null ? el('span', 'muted', 'tinggi tidak tercatat (digambar datar)') : `${nf(hm, 1)} m, sumber ${HEIGHT_SRC_LABEL[g.heightSrc[i]]}`, hm === null ? undefined : stHgt);
    row(dl, 'Elevasi tanah z₀', at && at.z0Cm[i] !== -32768 ? `${nf(at.z0Cm[i] / 100)} m` : 'tidak tercatat', stDem);
    const dep = mr ? mr.depth[d.cell[i]] : null;
    row(dl, mr ? `Kedalaman ${mr.year}` : 'Kedalaman', dep === null ? 'menghitung…' : dep > 0 ? `${nf(dep / 100)} m, kelas ${CLS_TXT[depthClassOf(dep)]}` : 'kering (tidak tergenang)', dep !== null && dep > 0 ? stDem : undefined);
    const k = d.kel[i];
    row(dl, 'Kelurahan', k === 0 ? 'Di luar poligon kelurahan DKI' : kelName.get(k) ?? `kelurahan ${k}`);
    box.append(dl, el('p', 'why', 'Tapak: Dinas CKTRP DKI Jakarta (Nyata). Tinggi hanya visualisasi, tidak dipakai menghitung genangan (METHODS §5).'));
  }

  function render(): void {
    box.replaceChildren();
    if (pickedB !== null && exposure?.geom && exposure.data) { renderBuilding(pickedB); return; }
    if (!picked) { box.append(el('p', 'field-note', 'Klik peta untuk melihat elevasi tanah Z_g, kedalaman, laju turun dan bangunan di titik itu.')); return; }
    const mr = mapResults.get();
    const r: CellReadout = readCell(picked, GRID, grids, mr?.g ?? 0, mr?.depth ?? null);
    if (!r.inGrid) { box.append(el('p', 'field-note', 'Titik di luar grid wilayah studi. Klik di dalam AOI.')); return; }
    const dl = el('dl', 'dl');
    row(dl, 'Koordinat', `${nf(r.lat, 5)}, ${nf(r.lon, 5)}`);
    row(dl, 'Sel grid', `kolom ${r.col}, baris ${r.row}`);
    if (r.sea) row(dl, 'Tutupan', 'laut terbuka (sea.bin); tanpa nilai Z_g');
    else row(dl, mr ? `Z_g(${mr.year})` : 'Z_g(t)', r.zgM === null ? 'tidak ada data DEM' : `${nf(r.zgM)} m MSL`, r.zgM === null ? undefined : stDem);
    if (!r.sea) {
      const d = r.depthCm;
      const depthTxt = d === null ? 'menghitung…' : d > 0 ? `${nf(d / 100)} m` : 'kering';
      const dd = el('span', d !== null && d > 0 ? undefined : 'muted', depthTxt);
      row(dl, 'Kedalaman d', dd, d !== null && d > 0 ? stDem : undefined);
      row(dl, 'Laju turun v', r.velNodata ? 'tidak diketahui (dihitung 0)' : `${nf(r.velMmYr as number, 0)} mm/thn`, r.velNodata ? undefined : stVel);
    }
    box.append(dl);
    if (mr) box.append(el('p', 'why', `Nilai untuk tahun ${mr.year}: Z_g = Z_g(t_d) + v · g(t), d = WL − Z_g bila terhubung ke laut (METHODS §2, §4).`));
  }

  function setMarker(p: LonLat): void {
    if (marker) viewer.entities.remove(marker);
    marker = viewer.entities.add({ position: Cartesian3.fromDegrees(p[0], p[1]), point: { pixelSize: 11, color: Color.TRANSPARENT, outlineColor: Color.fromCssColorString(themeColors().accent), outlineWidth: 3 } });
  }

  const handler = new ScreenSpaceEventHandler(viewer.canvas);
  handler.setInputAction((m: { position: { x: number; y: number } }) => {
    if (mapMode.busy()) return;
    const bi = exposure?.lod1 ? exposure.lod1.pickIndex(viewer.scene.pick(m.position as never)) : null;
    if (bi !== null) { pickedB = bi; exposure!.lod1!.select(bi); if (marker) { viewer.entities.remove(marker); marker = null; } render(); return; }
    if (pickedB !== null) { pickedB = null; exposure?.lod1?.select(null); }
    const c = viewer.camera.pickEllipsoid(m.position as never, viewer.scene.globe.ellipsoid);
    if (!c) return;
    const g = Cartographic.fromCartesian(c);
    picked = [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)];
    setMarker(picked);
    render();
  }, ScreenSpaceEventType.LEFT_CLICK);
  mapResults.subscribe(() => { if (picked || pickedB !== null) render(); });
  render();
  (window as any).__inspect = (p: LonLat) => { picked = p; pickedB = null; setMarker(p); render(); };
  return {
    refreshTheme() { if (picked) setMarker(picked); },
    showBuilding(i) { pickedB = i; picked = null; if (marker) { viewer.entities.remove(marker); marker = null; } exposure?.lod1?.select(i); render(); },
  };
}
