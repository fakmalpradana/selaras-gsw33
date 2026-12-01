// Rob module controller: wires state -> flood worker -> Cesium imagery (themed depth palette) + indicators + shared results.
// The area-vs-year series and the reference-year numbers live in modules/analysis.
import { Rectangle, SingleTileImageryProvider, SplitDirection, type ImageryLayer, type Viewer } from 'cesium';
import { AOI } from '../../core/aoi';
import type { Assets } from '../../core/loader';
import { store } from '../../state';
import type { RobPanel } from '../../ui/layout';
import { themeColors } from '../../ui/theme';
import { buildStructureInputs, structuresKey } from '../gsw/logic';
import { registry } from '../gsw/registry';
import type { ExposureController } from '../exposure';
import { createSplitDivider } from '../gsw/compare';
import { FloodClient } from './client';
import { mapResults } from './results';
import { computeIndicators, defaultTideLevel, depthToRgba, makeParamsFor, paletteFromHex, type SlrJson } from './logic';

const DEBOUNCE_MS = 80;

/** One imagery layer slot for a depth raster; the previous layer is removed only after the new one is added. */
class DepthLayer {
  private canvas = document.createElement('canvas');
  private cctx: CanvasRenderingContext2D;
  private img: ImageData;
  private layer: ImageryLayer | null = null;
  private seq = 0;
  private last: { depth: Int16Array; split: SplitDirection } | null = null;
  visible = true;
  constructor(private viewer: Viewer, private rect: Rectangle, W: number, H: number) {
    this.canvas.width = W; this.canvas.height = H;
    this.cctx = this.canvas.getContext('2d')!;
    this.img = this.cctx.createImageData(W, H);
  }
  async show(depth: Int16Array, split: SplitDirection): Promise<void> {
    this.last = { depth, split };
    depthToRgba(depth, this.img.data, paletteFromHex(themeColors().depth)); // Siang / Malam ramp from the CSS tokens
    this.cctx.putImageData(this.img, 0, 0);
    const seq = ++this.seq;
    const blob = await new Promise<Blob | null>((r) => this.canvas.toBlob(r, 'image/png'));
    if (!blob || seq !== this.seq) return;
    const url = URL.createObjectURL(blob);
    const prov = await SingleTileImageryProvider.fromUrl(url, { rectangle: this.rect });
    if (seq !== this.seq) { URL.revokeObjectURL(url); return; }
    const old = this.layer;
    this.layer = this.viewer.imageryLayers.addImageryProvider(prov);
    this.layer.splitDirection = split;
    this.layer.show = this.visible;
    if (old) this.viewer.imageryLayers.remove(old, true);
  }
  /** Re-render the last raster (theme change). */
  recolor(): void { if (this.last) void this.show(this.last.depth, this.last.split); }
  setVisible(v: boolean): void { this.visible = v; if (this.layer) this.layer.show = v; }
  clear(): void {
    this.seq++;
    this.last = null;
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
  const rect = Rectangle.fromDegrees(AOI.west, AOI.south, AOI.east, AOI.north);
  // NOTE: the grid is EPSG:32748; it is draped on the lon/lat AOI rectangle as an approximation. UTM grid north
  // is not exactly geographic north, so edges skew by up to ~1 cell (10 m) across the AOI. No reprojection (no proj dep).
  // GSW segments use the same affine mapping (modules/gsw/logic.ts lonLatToGrid) so walls and flood layer agree.
  const mainLayer = new DepthLayer(viewer, rect, W, H);
  const baseLayer = new DepthLayer(viewer, rect, W, H); // compare mode: left half, "tanpa GSW"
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
    void mainLayer.show(r.depth, s.compare ? SplitDirection.RIGHT : SplitDirection.NONE);
    if (rb) void baseLayer.show(rb.depth, SplitDirection.LEFT); else baseLayer.clear();
    mapResults.set({ year: s.year, wlM: p.wlM, g: p.g, depth: r.depth, wetAreaHa: r.stats.wetAreaHa, baseAreaHa: rb ? rb.stats.wetAreaHa : null, compare: s.compare, buildings: r.buildings });
    (window as any).__robLast = { year: s.year, stats: r.stats, wlM: p.wlM, baseStats: rb?.stats ?? null, compare: s.compare };
  }

  registry.subscribe(() => { if (syncStructures()) schedule(); });
  store.subscribe(() => { syncStructures(); schedule(); });
  schedule();
  return { refreshTheme() { mainLayer.recolor(); baseLayer.recolor(); } };
}
