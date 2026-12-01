// Rob module controller: wires state -> flood worker -> Cesium imagery (themed depth palette) + indicators + shared results.
// The area-vs-year series and the reference-year numbers live in modules/analysis.
import { Rectangle, SingleTileImageryProvider, SplitDirection, type ImageryLayer, type Viewer } from 'cesium';
import { gridWarp } from '../../core/aoi';
import { warpRgba, type Warp } from '../../core/geo';
import type { Assets } from '../../core/loader';
import { store } from '../../state';
import type { RobPanel } from '../../ui/layout';
import { themeColors } from '../../ui/theme';
import { buildStructureInputs, structuresKey } from '../gsw/logic';
import { registry } from '../gsw/registry';
import type { ExposureController } from '../exposure';
import { createSplitDivider } from '../gsw/compare';
import { FloodClient } from './client';
import { floodOpacity } from './opacity';
import { mapResults } from './results';
import { computeIndicators, defaultTideLevel, depthToRgba, makeParamsFor, paletteFromHex, type SlrJson } from './logic';

const DEBOUNCE_MS = 80;
const SWAP_TIMEOUT_MS = 500;

/** One imagery layer slot for a depth raster; the previous layer is removed only after the new one is added. */
class DepthLayer {
  private canvas = document.createElement('canvas');
  private cctx: CanvasRenderingContext2D;
  private img: ImageData; // lon/lat-space image (warped from the UTM grid)
  private cells: Uint8ClampedArray; // RGBA per grid cell, before the warp
  private layer: ImageryLayer | null = null;
  private pending: ImageryLayer | null = null; // incoming layer, kept hidden-behind-old until drawn
  private cancelWait: (() => void) | null = null;
  private seq = 0;
  private inflight = 0; // show() calls currently running
  private recolorQueued = false; // a theme change arrived while a show was in flight
  private last: { depth: Int16Array; split: SplitDirection } | null = null;
  visible = true;
  private rect: Rectangle;
  constructor(private viewer: Viewer, private warp: Warp, W: number, H: number) {
    this.rect = Rectangle.fromDegrees(warp.rect.west, warp.rect.south, warp.rect.east, warp.rect.north);
    this.canvas.width = warp.width; this.canvas.height = warp.height;
    this.cctx = this.canvas.getContext('2d')!;
    this.img = this.cctx.createImageData(warp.width, warp.height);
    this.cells = new Uint8ClampedArray(W * H * 4);
  }
  /** Resolves true once this call's raster is drawn and swapped in; false when superseded by a newer show()/clear(). */
  async show(depth: Int16Array, split: SplitDirection): Promise<boolean> {
    this.inflight++;
    try { return await this.showInner(depth, split); }
    finally {
      this.inflight--;
      if (this.inflight === 0 && this.recolorQueued) {
        this.recolorQueued = false;
        if (this.last) void this.show(this.last.depth, this.last.split).catch(() => {});
      }
    }
  }
  private async showInner(depth: Int16Array, split: SplitDirection): Promise<boolean> {
    this.last = { depth, split };
    depthToRgba(depth, this.cells, paletteFromHex(themeColors().depth)); // Siang / Malam ramp from the CSS tokens
    warpRgba(this.cells, this.warp.lookup, this.img.data); // UTM grid -> lon/lat image (core/geo buildWarp)
    this.cctx.putImageData(this.img, 0, 0);
    const seq = ++this.seq;
    // toDataURL is synchronous and ~100x faster than toBlob here (toBlob queues behind rendering); no object URL to revoke.
    const url = this.canvas.toDataURL('image/png');
    const prov = await SingleTileImageryProvider.fromUrl(url, { rectangle: this.rect });
    if (seq !== this.seq) return false;
    this.dropPending(); // at most 2 flood layers: the visible one + this incoming one
    const layers = this.viewer.imageryLayers;
    const next = layers.addImageryProvider(prov);
    next.splitDirection = split;
    next.show = this.visible;
    next.alpha = floodOpacity.get();
    this.pending = next;
    await this.whenDrawn();
    if (this.pending !== next) return false; // superseded while waiting; dropPending already removed it
    const old = this.layer;
    this.layer = next;
    this.pending = null;
    if (old) layers.remove(old, true);
    return true;
  }
  /** Wait for >= 2 rendered frames with the globe settled; fall back after SWAP_TIMEOUT_MS. */
  private whenDrawn(): Promise<void> {
    return new Promise((resolve) => {
      const scene = this.viewer.scene;
      let frames = 0;
      const finish = (): void => { scene.postRender.removeEventListener(onFrame); window.clearTimeout(tm); this.cancelWait = null; resolve(); };
      const onFrame = (): void => { if (++frames >= 2 && scene.globe.tilesLoaded) finish(); };
      const tm = window.setTimeout(finish, SWAP_TIMEOUT_MS);
      this.cancelWait?.(); // resolves a previous waiter (its pending layer is already dropped)
      this.cancelWait = finish;
      scene.postRender.addEventListener(onFrame);
    });
  }
  private dropPending(): void {
    if (this.pending) { this.viewer.imageryLayers.remove(this.pending, true); this.pending = null; }
    this.cancelWait?.();
  }
  /** Re-render the last raster (theme change). */
  recolor(): void {
    if (!this.last) return;
    if (this.inflight > 0) { this.recolorQueued = true; return; } // never cancel an in-flight layer; re-run after it is drawn
    void this.show(this.last.depth, this.last.split).catch(() => {});
  }
  setAlpha(a: number): void { if (this.layer) this.layer.alpha = a; if (this.pending) this.pending.alpha = a; }
  setVisible(v: boolean): void { this.visible = v; if (this.layer) this.layer.show = v; if (this.pending) this.pending.show = v; }
  clear(): void {
    this.seq++;
    this.last = null;
    this.recolorQueued = false;
    this.dropPending();
    if (this.layer) { this.viewer.imageryLayers.remove(this.layer, true); this.layer = null; }
  }
}

export function initRob(viewer: Viewer, panel: RobPanel, assets: Assets, exposure?: ExposureController): { refreshTheme(): void } {
  const none = { refreshTheme() { /* module disabled */ } };
  const dem = assets.grids.dem, vel = assets.grids.vel, sea = assets.grids.sea;
  const tide = assets.tide as { tide_type: string; levels_m: Record<string, number> } | undefined;
  const slr = assets.slr as SlrJson | undefined;
  if (!dem || !vel || !sea || !tide || !slr) { console.warn('Data DEM/vel/sea/pasut/SLR tidak lengkap; modul Rob nonaktif.'); return none; }

  // Default tide from tide.json (METHODS §1).
  store.set({ tide: defaultTideLevel(tide.tide_type) });

  const { width: W, height: H, cell_m } = dem.header;
  const cellHa = (cell_m * cell_m) / 10000;
  const grids = { dem: dem.data as Int16Array, vel: vel.data as Int16Array, sea: sea.data as Uint8Array, width: W, height: H };
  const mapClient = new FloodClient(grids, cell_m);
  if (exposure?.cells) mapClient.setBuildings(exposure.cells);
  const paramsFor = makeParamsFor(tide, slr, dem.header.epoch);

  // ---- map layer ----
  // The grid is EPSG:32748 (UTM 48S, rotated ~0.2 deg against lon/lat): it is warped through a lookup table built from the
  // exact transverse Mercator (core/geo), so a cell is drawn where its building / GSW cells really are.
  const warp = gridWarp();
  const mainLayer = new DepthLayer(viewer, warp, W, H);
  const baseLayer = new DepthLayer(viewer, warp, W, H); // compare mode: left half, "tanpa GSW"
  floodOpacity.subscribe((a) => { mainLayer.setAlpha(a); baseLayer.setAlpha(a); viewer.scene.requestRender(); });
  const divider = createSplitDivider(viewer, viewer.container as HTMLElement);
  let baseClient: FloodClient | null = null; // lazily created; gets only non-gsw33 (existing) structures
  panel.floodToggle.addEventListener('change', () => { mainLayer.setVisible(panel.floodToggle.checked); baseLayer.setVisible(panel.floodToggle.checked); });

  // ---- structures (from gsw registry + state) ----
  let structKey = '';
  function syncStructures(): boolean {
    const inputs = buildStructureInputs(registry.all(), store.get().structures, vel!.data as Int16Array);
    const key = structuresKey(inputs);
    if (key === structKey) return false;
    structKey = key;
    mapClient.setStructures(inputs);
    syncBase();
    (window as any).__robStructures = inputs.map((i) => ({ id: i.id, cells: i.cells.length, params: i.params }));
    return true;
  }
  // Baseline ("tanpa GSW") keeps existing structures (kind !== 'gsw33'), e.g. NCICD dikes.
  let baseKey = '';
  function syncBase(): void {
    if (!baseClient) return;
    const inputs = buildStructureInputs(registry.all().filter((x) => x.kind !== 'gsw33'), store.get().structures, vel!.data as Int16Array);
    const key = structuresKey(inputs);
    if (key === baseKey) return;
    baseKey = key;
    baseClient.setStructures(inputs);
  }
  syncStructures();

  // ---- run on state change (debounced, stale results dropped) ----
  let timer: number | undefined;
  let latest = 0;
  function schedule(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(runMain, DEBOUNCE_MS);
  }
  async function runMain(): Promise<void> {
    const s = store.get();
    const my = ++latest;
    syncStructures();
    const p = paramsFor(s, s.percentile, s.year);
    panel.setIndicators({ wlM: p.wlM, wetAreaHa: null, meanZgM: null, wetVelNodataCells: null, wetVelNodataHa: null, busy: true });
    if (s.compare && !baseClient) {
      baseClient = new FloodClient(grids, cell_m);
      baseKey = '\0';
    }
    syncBase();
    // Compare mode: second run without gsw33 segments (existing dikes kept) (left), main run WITH structures (right).
    const [r, rb] = await Promise.all([mapClient.run(p, !!exposure?.cells), s.compare && baseClient ? baseClient.run(p) : Promise.resolve(null)]);
    if (my !== latest) return; // stale
    const ind = computeIndicators(dem!.data as Int16Array, vel!.data as Int16Array, sea!.data as Uint8Array, r.depth, p.g);
    panel.setIndicators({
      wlM: p.wlM, wetAreaHa: r.stats.wetAreaHa, meanZgM: ind.meanZgM,
      wetVelNodataCells: ind.wetVelNodataCells, wetVelNodataHa: ind.wetVelNodataCells * cellHa, busy: false,
      compare: s.compare, wetAreaBaseHa: rb ? rb.stats.wetAreaHa : null,
    });
    exposure?.update(r.depth, r.buildings, s.compare);
    divider.show(s.compare);
    const shown = [mainLayer.show(r.depth, s.compare ? SplitDirection.RIGHT : SplitDirection.NONE)];
    if (rb) shown.push(baseLayer.show(rb.depth, SplitDirection.LEFT)); else baseLayer.clear();
    // Playback hook (ui/layout timeline): announce the year once its flood layer is on screen.
    void Promise.all(shown).then((ok) => { if (my === latest && ok.every(Boolean)) window.dispatchEvent(new CustomEvent('selaras:flood-shown', { detail: { year: s.year } })); }).catch(() => {});
    mapResults.set({ year: s.year, wlM: p.wlM, g: p.g, depth: r.depth, wetAreaHa: r.stats.wetAreaHa, baseAreaHa: rb ? rb.stats.wetAreaHa : null, compare: s.compare, buildings: r.buildings });
    (window as any).__robLast = { year: s.year, stats: r.stats, wlM: p.wlM, baseStats: rb?.stats ?? null, compare: s.compare };
  }

  registry.subscribe(() => { if (syncStructures()) schedule(); });
  store.subscribe(() => { syncStructures(); schedule(); });
  schedule();
  return { refreshTheme() { mainLayer.recolor(); baseLayer.recolor(); } };
}
