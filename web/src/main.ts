import { Viewer, Rectangle, Ion, ImageryLayer, OpenStreetMapImageryProvider } from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './ui/style.css';
import { AOI } from './core/aoi';
import { loadAssets, loadExposureAssets } from './core/loader';
import { seedStructures } from './state';
import { buildLayout } from './ui/layout';
import { initRob } from './modules/rob';
import { initGsw } from './modules/gsw';
import { initExposure } from './modules/exposure';
import { initProfile } from './modules/profile';
import { initAbout } from './ui/about';
import { initMethods, initMethodsRoutes, attachMethodsButtons, type MethodsData } from './modules/methods';

Ion.defaultAccessToken = ''; // no Ion; OSM base until T01 terrain lands
const layout = buildLayout(document.getElementById('app')!);

const viewer = new Viewer(layout.cesiumHost, {
  baseLayer: new ImageryLayer(new OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' })),
  baseLayerPicker: false, geocoder: false, timeline: false, animation: false, navigationInstructionsInitiallyVisible: false,
});
viewer.camera.setView({ destination: Rectangle.fromDegrees(AOI.west, AOI.south, AOI.east, AOI.north) });
(window as any).viewer = viewer;

loadAssets().then(async (assets) => {
  await loadExposureAssets(assets);
  layout.setAssets(assets);
  initAbout(assets.datasets);
  if (assets.structures) seedStructures(assets.structures.features);
  initGsw(viewer, layout.gsw, assets); // before initRob: rob reads the segment registry
  const dem = assets.grids.dem;
  const exposure = dem ? initExposure(viewer, layout.exposure, assets, dem.header.width, dem.header.height) : undefined;
  initRob(viewer, layout.rob, assets, exposure);
  initProfile(viewer, layout.profile, assets);
  if (assets.methods) {
    initMethods(assets.methods as MethodsData);
    initMethodsRoutes();
    attachMethodsButtons(document.body);
  }
});
