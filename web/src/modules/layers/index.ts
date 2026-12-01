// Optional map layers: InSAR settling rate (vel.bin) and DEM source (dem_source.bin) as single-tile canvases.
// Each toggle row is revealed only when its grid loaded (nothing is shown that cannot be drawn).
import { Rectangle, SingleTileImageryProvider, type ImageryLayer, type Viewer } from 'cesium';
import { AOI } from '../../core/aoi';
import { NODATA } from '../../core/hydro';
import type { Assets, Grid } from '../../core/loader';
import type { LayerToggles } from '../../ui/layout';
import { hexToRgb } from '../rob/logic';
import { cssVar } from '../../ui/theme';
import { el } from '../../ui/dom';

/** p-th percentile (0..1) of the magnitudes of negative (sinking) values on land cells; the colour scale is data-derived, not a design number. */
export function sinkingScale(vel: Int16Array, sea: Uint8Array, p = 0.98): number {
  const hist = new Uint32Array(32769);
  let n = 0;
  for (let i = 0; i < vel.length; i++) {
    const v = vel[i];
    if (v === NODATA || sea[i] === 1 || v >= 0) continue;
    hist[-v]++; n++;
  }
  if (!n) return 1;
  const target = Math.ceil(n * p);
  let acc = 0;
  for (let m = 0; m <= 32768; m++) { acc += hist[m]; if (acc >= target) return Math.max(1, m); }
  return 1;
}

export function initLayers(viewer: Viewer, ui: LayerToggles, assets: Assets): { refreshTheme(): void } {
  const vel = assets.grids.vel, sea = assets.grids.sea, src = assets.grids.dem_source;
  const rect = Rectangle.fromDegrees(AOI.west, AOI.south, AOI.east, AOI.north);
  const refreshers: (() => void)[] = [];

  function overlay(grid: Grid, paint: (img: ImageData) => void, toggle: HTMLInputElement, id: 'vel' | 'demsrc'): void {
    const { width: W, height: H } = grid.header;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    let layer: ImageryLayer | null = null;
    let seq = 0;
    async function draw(): Promise<void> {
      const my = ++seq;
      const img = ctx.createImageData(W, H);
      paint(img);
      ctx.putImageData(img, 0, 0);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
      if (!blob || my !== seq) return;
      const url = URL.createObjectURL(blob);
      const prov = await SingleTileImageryProvider.fromUrl(url, { rectangle: rect });
      if (my !== seq) { URL.revokeObjectURL(url); return; }
      const old = layer;
      // index 1: above the basemap, below the flood raster and everything added later
      layer = viewer.imageryLayers.addImageryProvider(prov, 1);
      layer.alpha = 0.8;
      if (old) viewer.imageryLayers.remove(old, true);
    }
    toggle.addEventListener('change', () => {
      if (toggle.checked) void draw();
      else { seq++; if (layer) { viewer.imageryLayers.remove(layer, true); layer = null; } }
    });
    refreshers.push(() => { if (toggle.checked) void draw(); });
    ui.reveal(id);
  }

  const legend = (host: HTMLElement, parts: { sw: string; text: string }[]): HTMLElement => {
    const box = el('div'); box.style.cssText = 'display:flex;flex-direction:column;gap:6px;font-size:12px';
    for (const p of parts) { const r = el('span', 'row'); const sw = el('span', 'sw'); sw.style.background = p.sw; r.append(sw, p.text); box.append(r); }
    host.append(box); return box;
  };

  if (vel && sea) {
    const scale = sinkingScale(vel.data as Int16Array, sea.data as Uint8Array);
    const box = legend(ui.legendHost, [{ sw: 'var(--accent)', text: `Laju turun InSAR: pekat = −${scale} mm/thn atau lebih (persentil 98 data)` }]);
    box.hidden = true;
    ui.vel.addEventListener('change', () => { box.hidden = !ui.vel.checked; });
    overlay(vel, (img) => {
      const c = hexToRgb(cssVar('--accent')) ?? [176, 36, 122];
      const v = vel.data as Int16Array, s = sea.data as Uint8Array;
      for (let i = 0; i < v.length; i++) {
        if (s[i] === 1 || v[i] === NODATA || v[i] >= 0) continue;
        const o = i * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2];
        img.data[o + 3] = Math.round(255 * Math.min(1, -v[i] / scale));
      }
    }, ui.vel, 'vel');
  }
  if (src) {
    const box = legend(ui.legendHost, [{ sw: 'var(--ok)', text: 'DTM 1,5 m (DKI)' }, { sw: 'var(--oker)', text: 'DEMNAS' }]);
    box.hidden = true;
    ui.demsrc.addEventListener('change', () => { box.hidden = !ui.demsrc.checked; });
    overlay(src, (img) => {
      const dtm = hexToRgb(cssVar('--ok')) ?? [47, 125, 79], dn = hexToRgb(cssVar('--oker')) ?? [138, 90, 0];
      const d = src.data as Uint8Array;
      for (let i = 0; i < d.length; i++) {
        const c = d[i] === 1 ? dtm : d[i] === 2 ? dn : null;
        if (!c) continue;
        const o = i * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
    }, ui.demsrc, 'demsrc');
  }
  return { refreshTheme() { refreshers.forEach((f) => f()); } };
}
