// Rob module controller: wires state -> flood workers -> Cesium imagery + indicators + Chart.js.
import { Rectangle, SingleTileImageryProvider, SplitDirection, type ImageryLayer, type Viewer } from 'cesium';
import Chart from 'chart.js/auto';
import { AOI } from '../../core/aoi';
import type { Assets, Grid } from '../../core/loader';
import { gOfT } from '../../core/projections';
import type { StructureInput } from '../../core/hydro';
import type { BuildingsMessage, FloodResponse, InitMessage, RunMessage } from '../../worker/flood.worker';
import { store, type AppState } from '../../state';
import type { RobPanel } from '../../ui/layout';
import { createBadge } from '../../ui/badges';
import { buildStructureInputs, structuresKey } from '../gsw/logic';
import { registry } from '../gsw/registry';
import type { ExposureController } from '../exposure';
import { createSplitDivider } from '../gsw/compare';
import {
  DEPTH_CLASSES, chartYears, composeWL, computeIndicators, defaultTideLevel, depthToRgba, effectiveTd, gScenario,
  type SlrJson,
} from './logic';

const DEBOUNCE_MS = 80;

class FloodClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, (r: Extract<FloodResponse, { type: 'result' }>) => void>();
  private ready: Promise<void>;
  constructor(private grids: { dem: Int16Array; vel: Int16Array; sea: Uint8Array; width: number; height: number }, private cellM: number,
    structures: StructureInput[] = []) {
    this.worker = new Worker(new URL('../../worker/flood.worker.ts', import.meta.url), { type: 'module' });
    this.ready = new Promise((res) => {
      this.worker.onmessage = (e: MessageEvent<FloodResponse>) => {
        const m = e.data;
        if (m.type === 'ready') res();
        else if (m.type === 'result') { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
        else console.error('flood worker:', m.message);
      };
    });
    this.postInit(structures);
  }
  private postInit(structures: StructureInput[]): void {
    // Copies: main thread keeps its own arrays for indicators.
    const g = this.grids;
    const init: InitMessage = {
      type: 'init', cellM: this.cellM, structures,
      grid: { width: g.width, height: g.height, dem: g.dem.slice(), vel: g.vel.slice(), sea: g.sea.slice() },
    };
    this.worker.postMessage(init);
  }
  /** Replace the structure set (worker takes structures only on init, so the grid is re-sent; messages stay ordered). */
  setStructures(structures: StructureInput[]): void { this.postInit(structures); }
  /** Building centroid cells for exposure counting (T11); the worker keeps them across init messages. */
  setBuildings(cell: Uint32Array): void { this.worker.postMessage({ type: 'buildings', cell: cell.slice() } satisfies BuildingsMessage); }
  async run(params: RunMessage['params'], withBuildings = false) {
    await this.ready;
    const id = this.nextId++;
    return new Promise<Extract<FloodResponse, { type: 'result' }>>((res) => {
      this.pending.set(id, res);
      this.worker.postMessage({ type: 'run', id, params, withBuildings } satisfies RunMessage);
    });
  }
}

/** One imagery layer slot for a depth raster; the previous layer is removed only after the new one is added. */
class DepthLayer {
  private canvas = document.createElement('canvas');
  private cctx: CanvasRenderingContext2D;
  private img: ImageData;
  private layer: ImageryLayer | null = null;
  private seq = 0;
  constructor(private viewer: Viewer, private rect: Rectangle, W: number, H: number) {
    this.canvas.width = W; this.canvas.height = H;
    this.cctx = this.canvas.getContext('2d')!;
    this.img = this.cctx.createImageData(W, H);
  }
  async show(depth: Int16Array, split: SplitDirection): Promise<void> {
    depthToRgba(depth, this.img.data);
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
    if (old) this.viewer.imageryLayers.remove(old, true);
  }
  clear(): void {
    this.seq++;
    if (this.layer) { this.viewer.imageryLayers.remove(this.layer, true); this.layer = null; }
  }
}

export function initRob(viewer: Viewer, panel: RobPanel, assets: Assets, exposure?: ExposureController): void {
  const dem = assets.grids.dem, vel = assets.grids.vel, sea = assets.grids.sea;
  const tide = assets.tide as { tide_type: string; levels_m: Record<string, number> } | undefined;
  const slr = assets.slr as SlrJson | undefined;
  if (!dem || !vel || !sea || !tide || !slr) { panel.chartNote.textContent = 'Data DEM/vel/sea/pasut/SLR tidak lengkap; modul Rob nonaktif.'; return; }

  // Legend (depth classes of METHODS §5) + status badge for the layer.
  panel.legend.replaceChildren();
  for (const c of DEPTH_CLASSES) {
    const row = document.createElement('div');
    const sw = document.createElement('span');
    sw.className = 'sw'; sw.style.background = `rgba(${c.rgba[0]},${c.rgba[1]},${c.rgba[2]},${c.rgba[3] / 255})`;
    row.append(sw, c.label);
    panel.legend.append(row);
  }
  const lb = document.createElement('div');
  lb.append('Layer genangan: ', createBadge(dem.header.status));
  panel.legend.append(lb);

  // Default tide from tide.json (METHODS §1).
  store.set({ tide: defaultTideLevel(tide.tide_type) });

  const { width: W, height: H, cell_m } = dem.header;
  const cellHa = (cell_m * cell_m) / 10000;
  const mapClient = new FloodClient({ dem: dem.data as Int16Array, vel: vel.data as Int16Array, sea: sea.data as Uint8Array, width: W, height: H }, cell_m);
  if (exposure?.cells) mapClient.setBuildings(exposure.cells);
  const chartClient = new FloodClient({ dem: dem.data as Int16Array, vel: vel.data as Int16Array, sea: sea.data as Uint8Array, width: W, height: H }, cell_m);

  const paramsFor = (s: AppState, pct: string, t: number) => {
    const td = effectiveTd(dem.header.epoch, s.td);
    return {
      t, wlM: composeWL(tide.levels_m, slr, s, pct, t),
      g: gOfT(t, td, gScenario(s)), eightNeighbour: s.connectivity === 8,
    };
  };

  // ---- map layer ----
  const rect = Rectangle.fromDegrees(AOI.west, AOI.south, AOI.east, AOI.north);
  // NOTE: the grid is EPSG:32748; it is draped on the lon/lat AOI rectangle as an approximation. UTM grid north
  // is not exactly geographic north, so edges skew by up to ~1 cell (10 m) across the AOI. No reprojection (no proj dep).
  // GSW segments use the same affine mapping (modules/gsw/logic.ts lonLatToGrid) so walls and flood layer agree.
  const mainLayer = new DepthLayer(viewer, rect, W, H);
  const baseLayer = new DepthLayer(viewer, rect, W, H); // compare mode: left half, "tanpa GSW"
  const divider = createSplitDivider(viewer, viewer.container as HTMLElement);
  let baseClient: FloodClient | null = null; // lazily created; gets only non-gsw33 (existing) structures

  // ---- structures (from gsw registry + state) ----
  let structKey = '';
  function syncStructures(): boolean {
    const inputs = buildStructureInputs(registry.all(), store.get().structures, vel!.data as Int16Array);
    const key = structuresKey(inputs);
    if (key === structKey) return false;
    structKey = key;
    mapClient.setStructures(inputs);
    chartClient.setStructures(inputs);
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
      baseClient = new FloodClient({ dem: dem!.data as Int16Array, vel: vel!.data as Int16Array, sea: sea!.data as Uint8Array, width: W, height: H }, cell_m);
      baseKey = '\0';
    }
    syncBase();
    // Compare mode: second run without gsw33 segments (existing dikes kept) (left), main run WITH structures (right).
    const [r, rb] = await Promise.all([mapClient.run(p, !!exposure?.cells), s.compare && baseClient ? baseClient.run(p) : Promise.resolve(null)]);
    if (my !== latest) return; // stale
    const ind = computeIndicators(dem.data as Int16Array, vel.data as Int16Array, sea.data as Uint8Array, r.depth, p.g);
    panel.setIndicators({
      wlM: p.wlM, wetAreaHa: r.stats.wetAreaHa, meanZgM: ind.meanZgM,
      wetVelNodataCells: ind.wetVelNodataCells, wetVelNodataHa: ind.wetVelNodataCells * cellHa, busy: false,
      compare: s.compare, wetAreaBaseHa: rb ? rb.stats.wetAreaHa : null,
    });
    exposure?.update(r.depth, r.buildings, s.compare);
    divider.show(s.compare);
    void mainLayer.show(r.depth, s.compare ? SplitDirection.RIGHT : SplitDirection.NONE);
    if (rb) void baseLayer.show(rb.depth, SplitDirection.LEFT); else baseLayer.clear();
    (window as any).__robLast = { year: s.year, stats: r.stats, wlM: p.wlM, baseStats: rb?.stats ?? null, compare: s.compare };
  }

  // ---- chart: wet area vs year, p17-p83 band ----
  const years = chartYears();
  const cache = new Map<string, number>();
  const chart = new Chart(panel.chartCanvas, {
    type: 'line',
    data: {
      labels: years,
      datasets: [
        { label: 'p17', data: [] as number[], borderWidth: 0, pointRadius: 0, backgroundColor: 'rgba(58,160,255,0.25)', fill: '+1' },
        { label: 'p83', data: [] as number[], borderWidth: 0, pointRadius: 0, backgroundColor: 'rgba(58,160,255,0.25)', fill: false },
        { label: 'Aktif', data: [] as number[], borderColor: '#3aa0ff', borderWidth: 2, pointRadius: 2, fill: false },
        { label: 'Tahun terpilih', data: [] as number[], borderColor: '#e6edf3', pointRadius: 5, showLine: false, fill: false },
      ],
    },
    options: {
      animation: false, responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: '#8da2b5', boxWidth: 10, filter: (i) => i.text !== 'p83' } } },
      scales: { x: { ticks: { color: '#8da2b5', maxTicksLimit: 8 } }, y: { ticks: { color: '#8da2b5' }, beginAtZero: true } },
    },
  });
  let chartSeq = 0;
  const scenKey = (s: AppState) => [s.ssp, s.subsidence, s.t_p, s.tau, s.t_s, s.tide, s.eta, s.td, s.connectivity, structKey].join('|');
  async function runChart(): Promise<void> {
    const s = store.get();
    const my = ++chartSeq;
    const key = scenKey(s);
    panel.chartNote.textContent = 'Menghitung seri…';
    for (const pct of ['p17', 'p50', 'p83']) {
      for (const y of years) {
        const ck = `${key}|${pct}|${y}`;
        if (cache.has(ck)) continue;
        const r = await chartClient.run(paramsFor(s, pct, y));
        if (my !== chartSeq || key !== scenKey(store.get())) return; // scenario or structures changed: abandon
        cache.set(ck, r.stats.wetAreaHa);
      }
    }
    drawChart();
  }
  function series(s: AppState, pct: string): number[] {
    const key = scenKey(s);
    return years.map((y) => cache.get(`${key}|${pct}|${y}`) ?? NaN);
  }
  function drawChart(): void {
    const s = store.get();
    chart.data.datasets[0].data = series(s, 'p17');
    chart.data.datasets[1].data = series(s, 'p83');
    chart.data.datasets[2].data = series(s, s.percentile);
    const act = series(s, s.percentile);
    chart.data.datasets[3].data = years.map((y, i) => (y === s.year ? act[i] : NaN));
    chart.update();
    panel.chartNote.textContent = `Pita = p17–p83; garis = ${s.percentile}; ${s.ssp}, 2026–2100 (langkah 5 tahun).`;
  }

  let chartTimer: number | undefined;
  let prev = store.get();
  const onStructuresMaybeChanged = (): void => {
    if (syncStructures()) { window.clearTimeout(chartTimer); chartTimer = window.setTimeout(runChart, 250); schedule(); }
  };
  registry.subscribe(onStructuresMaybeChanged);
  store.subscribe((s) => {
    const structChanged = syncStructures();
    const chartDirty = structChanged || scenKey(s) !== scenKey(prev);
    const yearOrPct = s.year !== prev.year || s.percentile !== prev.percentile;
    prev = s;
    schedule();
    if (chartDirty) { window.clearTimeout(chartTimer); chartTimer = window.setTimeout(runChart, 250); }
    else if (yearOrPct) drawChart();
  });
  schedule();
  void runChart();
}
