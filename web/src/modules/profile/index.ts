// Cross-section profile (T13): pick 2 points on the globe -> Chart.js profile of Z_g(x,t), WL(t), structure crest C_k(t),
// sea cells. Re-computed whenever timeline / scenario / structures change.
import {
  Cartesian3, Cartographic, Color, Math as CMath, ScreenSpaceEventHandler, ScreenSpaceEventType, type Entity, type Viewer,
} from 'cesium';
import Chart from 'chart.js/auto';
import { AOI } from '../../core/aoi';
import type { Assets } from '../../core/loader';
import { gOfT } from '../../core/projections';
import { store } from '../../state';
import type { ProfilePanel } from '../../ui/layout';
import { createBadge } from '../../ui/badges';
import { mapMode } from '../../ui/mode';
import { CHART_FONT, themeColors } from '../../ui/theme';
import { buildStructureInputs } from '../gsw/logic';
import { lonLatToGrid, type LonLat } from '../gsw/logic';
import { registry } from '../gsw/registry';
import { composeWL, effectiveTd, gScenario, type SlrJson } from '../rob/logic';
import { buildProfile, parseDatumOffset, sampleLine, structureCellMap, type ProfileSample, type ProfileSeries } from './logic';

const nf = (v: number, d = 2) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

const BTN_LABEL = 'Buat profil melintang';

export function initProfile(viewer: Viewer, panel: ProfilePanel, assets: Assets): { refreshTheme(): void } {
  const noop = { refreshTheme() { /* no module */ } };
  const dem = assets.grids.dem, vel = assets.grids.vel, sea = assets.grids.sea;
  const tide = assets.tide as { levels_m: Record<string, number> } | undefined;
  const slr = assets.slr as SlrJson | undefined;
  if (!dem || !vel || !sea || !tide || !slr) {
    panel.btn.disabled = true; panel.hint.textContent = 'Data DEM/vel/sea/pasut/SLR tidak lengkap; profil nonaktif.'; return noop;
  }
  const { width: W, height: H, cell_m } = dem.header;
  const offsetM = parseDatumOffset(dem.header.source); // null = not recorded -> treated as no shift, stated in the note
  const grid = { dem: dem.data as Int16Array, vel: vel.data as Int16Array, sea: sea.data as Uint8Array };

  let line: [LonLat, LonLat] | null = null;
  let samples: ProfileSample[] = [];
  let series: ProfileSeries | null = null;

  const chart = new Chart(panel.canvas, {
    type: 'line',
    data: {
      datasets: [
        { label: 'Z_g(x,t) datum asli', data: [], borderWidth: 2, pointRadius: 0, spanGaps: false },
        { label: 'Z_g(x,t) datum diselaraskan', data: [], borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, spanGaps: false, hidden: true },
        { label: 'WL(t)', data: [], borderWidth: 2, pointRadius: 0 },
        { label: 'Puncak struktur C_k(t)', data: [], showLine: false, pointStyle: 'rect', pointRadius: 4 },
        { label: 'Laut terbuka (sel sea.bin)', data: [], showLine: false, pointStyle: 'triangle', pointRadius: 3 },
      ],
    },
    options: {
      animation: false, responsive: true, maintainAspectRatio: false, parsing: false,
      plugins: { legend: { labels: { boxWidth: 10 } } },
      scales: {
        x: { type: 'linear', title: { display: true, text: 'Jarak sepanjang garis (m)' } },
        y: { title: { display: true, text: 'Elevasi (m)' } },
      },
    },
  });
  /** Chart.js has no CSS: push the active theme's tokens into every colour option (Siang / Malam). */
  function applyTheme(): void {
    const c = themeColors();
    const cols = [c.oker, c.ok, c.accent, c.danger, c.depth[1]];
    chart.data.datasets.forEach((d, i) => { (d as any).borderColor = cols[i]; (d as any).backgroundColor = cols[i]; });
    const o = chart.options as any;
    o.font = { family: CHART_FONT };
    o.plugins.legend.labels.color = c.muted;
    for (const ax of ['x', 'y']) { o.scales[ax].ticks.color = c.muted; o.scales[ax].title.color = c.muted; o.scales[ax].grid = { color: c.rule }; o.scales[ax].border = { color: c.rule }; }
    chart.update('none');
  }
  applyTheme();

  const pts = (x: number[], y: (number | null)[]) => x.map((xx, i) => ({ x: xx, y: y[i] as number }));
  const only = (x: number[], y: (number | null)[]) => x.flatMap((xx, i) => (y[i] === null ? [] : [{ x: xx, y: y[i] as number }]));

  function datumNote(): void {
    const aligned = panel.datumSelect.value === 'selaras';
    panel.datumNote.replaceChildren();
    panel.datumNote.append(createBadge('Sintetis'), ' ');
    panel.datumNote.append(offsetM === null
      ? 'Offset datum DEM ke MSL Jakarta tidak tercatat; tidak ada pergeseran yang diterapkan (kedua garis identik).'
      : `Offset datum DEM ke MSL Jakarta = ${nf(offsetM, 1)} m (parameter, tanpa titik ikat ke MSL UHSLC 161): ${offsetM === 0 ? 'tidak ada pergeseran yang diterapkan, garis "diselaraskan" identik dengan "asli". ' : ''}${aligned ? 'Garis hijau putus-putus = datum diselaraskan.' : 'Pilih "Datum diselaraskan" untuk menampilkan garis kedua (nilai tersimpan di dem.bin sudah memuat offset; datum asli = nilai tersimpan − offset).'}`);
  }

  function refresh(): void {
    if (!line) return;
    const s = store.get();
    const wlM = composeWL(tide!.levels_m, slr!, s, s.percentile, s.year);
    const g = gOfT(s.year, effectiveTd(dem!.header.epoch, s.td), gScenario(s));
    const structs = buildStructureInputs(registry.all(), s.structures, grid.vel);
    series = buildProfile(samples, grid, structureCellMap(structs), s.year, g, wlM, offsetM ?? 0);
    const { x } = series;
    chart.data.datasets[0].data = pts(x, series.zg) as never;
    chart.data.datasets[1].data = pts(x, series.zgAligned) as never;
    chart.data.datasets[1].hidden = panel.datumSelect.value !== 'selaras';
    chart.data.datasets[2].data = x.length ? [{ x: x[0], y: wlM }, { x: x[x.length - 1], y: wlM }] as never : [];
    chart.data.datasets[3].data = only(x, series.crest) as never;
    chart.data.datasets[4].data = x.flatMap((xx, i) => (series!.sea[i] ? [{ x: xx, y: wlM }] : [])) as never;
    chart.update('none');
    const seaN = series.sea.filter(Boolean).length;
    const crestN = series.crest.filter((c) => c !== null).length;
    panel.info.textContent = `Tahun ${s.year}: WL = ${nf(wlM)} m, g = ${nf(g, 1)} tahun; ${samples.length} sel sepanjang ${nf(x.length ? x[x.length - 1] : 0, 0)} m; ` +
      `${seaN} sel laut (ditandai segitiga, tanpa nilai dasar); ${crestN} sel struktur selesai. ` +
      `Batimetri tidak tersedia (BATNAS belum ada): dasar laut tidak digambar. Sel DEM nodata = celah; v nodata dihitung v = 0 (${series.velNodata} sel).`;
    (window as any).__profileLast = { year: s.year, wlM, g, n: samples.length, seaCells: seaN, crestCells: crestN, series };
  }
  datumNote();
  panel.datumSelect.addEventListener('change', () => { datumNote(); refresh(); });

  let timer: number | undefined;
  const schedule = (): void => { window.clearTimeout(timer); timer = window.setTimeout(refresh, 60); };
  store.subscribe(() => { if (line && !panel.drawer.hidden) schedule(); });
  registry.subscribe(() => { if (line && !panel.drawer.hidden) schedule(); });

  // ---- markers on the globe ----
  let markers: Entity[] = [];
  const clearMarkers = (): void => { for (const m of markers) viewer.entities.remove(m); markers = []; };
  function drawMarkers(a: LonLat, b: LonLat | null): void {
    clearMarkers();
    for (const p of b ? [a, b] : [a]) {
      markers.push(viewer.entities.add({ position: Cartesian3.fromDegrees(p[0], p[1]), point: { pixelSize: 9, color: Color.fromCssColorString(themeColors().accent), outlineColor: Color.fromCssColorString(themeColors().surface0), outlineWidth: 2 } }));
    }
    if (b) markers.push(viewer.entities.add({ polyline: { positions: Cartesian3.fromDegreesArray([a[0], a[1], b[0], b[1]]), width: 2, material: Color.fromCssColorString(themeColors().accent) } }));
  }

  function setLine(a: LonLat, b: LonLat): void {
    line = [a, b];
    samples = sampleLine(lonLatToGrid(a, AOI, W, H), lonLatToGrid(b, AOI, W, H), W, H, cell_m);
    drawMarkers(a, b);
    panel.drawer.hidden = false;
    refresh();
  }

  // ---- picking (2 clicks) ----
  let picking = false;
  let first: LonLat | null = null;
  let handler: ScreenSpaceEventHandler | null = null;
  const pick = (pos: { x: number; y: number }): LonLat | null => {
    const c = viewer.camera.pickEllipsoid(pos as never, viewer.scene.globe.ellipsoid);
    if (!c) return null;
    const g = Cartographic.fromCartesian(c);
    return [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)];
  };
  const inAoi = (p: LonLat): boolean => p[0] >= AOI.west && p[0] <= AOI.east && p[1] >= AOI.south && p[1] <= AOI.north;
  function stopPick(msg: string): void {
    picking = false; first = null; mapMode.set('profile', false);
    handler?.destroy(); handler = null;
    window.removeEventListener('keydown', onKey);
    viewer.canvas.style.cursor = '';
    panel.btn.textContent = BTN_LABEL;
    panel.hint.textContent = msg;
  }
  function onKey(e: KeyboardEvent): void { if (e.key === 'Escape') { clearMarkers(); stopPick('Dibatalkan.'); } }
  function startPick(): void {
    picking = true; first = null; mapMode.set('profile', true);
    clearMarkers();
    panel.btn.textContent = 'Batal';
    panel.hint.textContent = 'Klik titik pertama (mis. di laut), lalu titik kedua (darat). Esc = batal.';
    viewer.canvas.style.cursor = 'crosshair';
    handler = new ScreenSpaceEventHandler(viewer.canvas);
    handler.setInputAction((m: { position: { x: number; y: number } }) => {
      const p = pick(m.position);
      if (!p) return;
      if (!inAoi(p)) { panel.hint.textContent = 'Titik di luar AOI diabaikan.'; return; }
      if (!first) { first = p; drawMarkers(p, null); panel.hint.textContent = 'Klik titik kedua.'; return; }
      const a = first;
      stopPick('Profil dibuat. Klik "Buat profil melintang" untuk garis baru.');
      setLine(a, p);
    }, ScreenSpaceEventType.LEFT_CLICK);
    window.addEventListener('keydown', onKey);
  }
  panel.btn.addEventListener('click', () => { if (picking) { clearMarkers(); stopPick('Dibatalkan.'); } else startPick(); });
  panel.closeBtn.addEventListener('click', () => { panel.drawer.hidden = true; clearMarkers(); line = null; });

  (window as any).__profile = { setLine };
  return { refreshTheme() { applyTheme(); if (line) drawMarkers(line[0], line[1]); } };
}
