// Map inspector: click the map -> readout of the cell (Z_g(t), depth, v, DEM source, statuses) for the year shown.
import { Cartesian3, Cartographic, Color, Math as CMath, ScreenSpaceEventHandler, ScreenSpaceEventType, type Entity, type Viewer } from 'cesium';
import { AOI } from '../../core/aoi';
import type { Assets } from '../../core/loader';
import { createBadge, type BadgeStatus } from '../../ui/badges';
import { el } from '../../ui/dom';
import { mapMode } from '../../ui/mode';
import { themeColors } from '../../ui/theme';
import { layerStatus } from '../../ui/layout';
import type { LonLat } from '../gsw/logic';
import { mapResults } from '../rob/results';
import { demSourceLabel, readCell, type CellReadout } from './logic';

const nf = (v: number, d = 2) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

export function initInspector(viewer: Viewer, box: HTMLElement, assets: Assets): { refreshTheme(): void } {
  const dem = assets.grids.dem, vel = assets.grids.vel, sea = assets.grids.sea;
  if (!dem || !vel || !sea) return { refreshTheme() { /* no data */ } };
  const { width: W, height: H } = dem.header;
  const grids = { dem: dem.data as Int16Array, vel: vel.data as Int16Array, sea: sea.data as Uint8Array, demSource: assets.grids.dem_source?.data as Uint8Array | undefined };
  const stDem = layerStatus(assets, 'dem') as BadgeStatus, stVel = layerStatus(assets, 'vel') as BadgeStatus;
  const stSrc = layerStatus(assets, 'dem_source') as BadgeStatus;
  let picked: LonLat | null = null;
  let marker: Entity | null = null;

  function row(dl: HTMLElement, k: string, v: string | HTMLElement, badge?: BadgeStatus): void {
    const dd = el('dd'); dd.append(v);
    if (badge) dd.append(' ', createBadge(badge));
    dl.append(el('dt', undefined, k), dd);
  }

  function render(): void {
    box.replaceChildren();
    if (!picked) { box.append(el('p', 'field-note', 'Klik peta untuk melihat elevasi tanah Z_g, kedalaman, laju turun dan sumber DEM di titik itu.')); return; }
    const mr = mapResults.get();
    const r: CellReadout = readCell(picked, AOI, W, H, grids, mr?.g ?? 0, mr?.depth ?? null);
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
      row(dl, 'Sumber DEM', demSourceLabel(r.demSource), r.demSource === null ? undefined : stSrc);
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
    const c = viewer.camera.pickEllipsoid(m.position as never, viewer.scene.globe.ellipsoid);
    if (!c) return;
    const g = Cartographic.fromCartesian(c);
    picked = [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)];
    setMarker(picked);
    render();
  }, ScreenSpaceEventType.LEFT_CLICK);
  mapResults.subscribe(() => { if (picked) render(); });
  render();
  (window as any).__inspect = (p: LonLat) => { picked = p; setMarker(p); render(); };
  return { refreshTheme() { if (picked) setMarker(picked); } };
}
