import { Cartesian3, Ion, Rectangle, Viewer } from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import '@fontsource-variable/plus-jakarta-sans';
import './ui/style.css';
import { AOI, setGrid } from './core/aoi';
import { isListed, loadAssets, loadExposureAssets, loadGrid } from './core/loader';
import { seedStructures, store } from './state';
import { buildLayout } from './ui/layout';
import { getTheme, initTheme, onThemeChange } from './ui/theme';
import { applyBasemap } from './ui/basemap';
import { initRob } from './modules/rob';
import { initGauge } from './modules/rob/gauge';
import { initGsw } from './modules/gsw';
import { initExposure } from './modules/exposure';
import { initProfile } from './modules/profile';
import { initInspector } from './modules/inspector';
import { initLayers } from './modules/layers';
import { initAoi } from './modules/aoi';
import { initSummary } from './modules/summary';
import { initData } from './modules/data';
import { analysis } from './modules/analysis';
import { initAbout } from './ui/about';
import { initMobile } from './ui/mobile';
import { initMethods, initMethodsRoutes, attachMethodsButtons, type MethodsData } from './modules/methods';

Ion.defaultAccessToken = ''; // no Ion: CARTO raster basemap, no terrain until T01
initTheme(); // before the UI is built, so the first paint already has the right tokens
const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const layout = buildLayout(document.getElementById('app')!);
for (const v of [layout.views.ringkasan, layout.views.data]) {
  const p = document.createElement('div'); p.className = 'page'; p.setAttribute('aria-busy', 'true');
  p.innerHTML = '<p class="muted">Memuat data…</p>'; v.replaceChildren(p);
}

// The Cesium viewer is created once and kept alive; it only renders while the Peta 3D view is on screen.
const viewer = new Viewer(layout.cesiumHost, {
  baseLayer: false, baseLayerPicker: false, geocoder: false, homeButton: false, sceneModePicker: false, navigationHelpButton: false,
  fullscreenButton: false, infoBox: false, selectionIndicator: false, timeline: false, animation: false, navigationInstructionsInitiallyVisible: false,
  useDefaultRenderLoop: false,
});
applyBasemap(viewer, getTheme());
let aoiRect = Rectangle.fromDegrees(AOI.west, AOI.south, AOI.east, AOI.north);
let framed = false;
layout.onView((v) => {
  if (v === 'peta') {
    viewer.useDefaultRenderLoop = true;
    viewer.resize();
    if (!framed) { framed = true; viewer.camera.setView({ destination: aoiRect }); }
    viewer.scene.requestRender();
  } else viewer.useDefaultRenderLoop = false;
});
const flyTo = (dest: Cartesian3 | Rectangle): void => { viewer.camera.flyTo({ destination: dest, duration: reducedMotion() ? 0 : 1.2 }); };
layout.zoom.in.addEventListener('click', () => viewer.camera.zoomIn(viewer.camera.positionCartographic.height * 0.4));
layout.zoom.out.addEventListener('click', () => viewer.camera.zoomOut(viewer.camera.positionCartographic.height * 0.6));
layout.zoom.home.addEventListener('click', () => flyTo(aoiRect));
initMobile(layout, viewer); // phone bottom sheet / tablet side panel; also keeps the Cesium canvas sized
(window as any).viewer = viewer;
(window as any).__analysis = analysis;
store.set({ year: 2050 }); // opening year: same as the approved design (the timeline still spans 2026–2100)

loadAssets().then(async (assets) => {
  await loadExposureAssets(assets);
  if (isListed(assets.datasets, 'dem_source.bin')) {
    try { assets.grids.dem_source = await loadGrid('dem_source'); } catch { /* optional layer: toggle stays hidden */ }
  }
  // Grid placement (dem.json) -> lon/lat bbox of its corners; every module maps cells through UTM 48S (core/geo).
  if (assets.grids.dem) { setGrid(assets.grids.dem.header); aoiRect = Rectangle.fromDegrees(AOI.west, AOI.south, AOI.east, AOI.north); framed = false; if (layout.currentView() === 'peta') { framed = true; viewer.camera.setView({ destination: aoiRect }); } }
  layout.setAssets(assets);
  initAbout(assets.datasets);
  if (assets.structures) seedStructures(assets.structures.features);
  const gsw = initGsw(viewer, layout.gsw, assets); // before initRob: rob reads the segment registry
  const dem = assets.grids.dem;
  const exposure = dem ? initExposure(viewer, layout.exposure, assets, dem.header.width, dem.header.height) : undefined;
  const rob = initRob(viewer, layout.rob, assets, exposure);
  analysis.init(assets, exposure?.data ?? null);
  const profile = initProfile(viewer, layout.profile, assets);
  const layers = initLayers(viewer, layout.layers, assets);
  const aoiLayer = initAoi(viewer, layout.layers, assets);
  const inspector = initInspector(viewer, layout.inspector.box, assets, exposure);
  initGauge(layout, assets);

  const summary = initSummary(layout.views.ringkasan, { assets, buildings: exposure?.data ?? null, openUpload: () => { layout.openUpload(); } });
  layout.gsw.uploadInput.addEventListener('change', () => { if (layout.gsw.uploadInput.files?.length) location.hash = '#/peta'; });
  const data = initData(layout.views.data, {
    assets, buildings: exposure?.data ?? null, attrs: exposure?.attrs ?? null,
    openUpload: () => { layout.openUpload(); },
    exportStructures: () => { if (!layout.gsw.exportBtn.disabled) layout.gsw.exportBtn.click(); },
    geom: exposure?.geom ?? null,
    exporter: exposure?.exporter ?? null,
    flyToBuilding(i) {
      window.setTimeout(() => { viewer.resize(); inspector.showBuilding(i); exposure?.lod1?.flyTo(i); }, 60);
    },
  });
  layout.onView((v) => { if (v === 'ringkasan') summary.onShow(); if (v === 'data') data.onShow(); });

  // Theme change: restyle everything that is not plain CSS (flood canvas, basemap, walls, points, Chart.js, minimap).
  onThemeChange((t) => {
    applyBasemap(viewer, t);
    rob.refreshTheme(); gsw.refreshTheme(); exposure?.refreshTheme(); profile.refreshTheme();
    layers.refreshTheme(); aoiLayer.refreshTheme(); inspector.refreshTheme(); summary.refreshTheme();
    viewer.scene.requestRender();
  });

  if (assets.methods) {
    initMethods(assets.methods as MethodsData);
    initMethodsRoutes();
    attachMethodsButtons(document.body);
  }
});
