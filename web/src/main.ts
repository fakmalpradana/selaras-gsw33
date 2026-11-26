import { Viewer, Rectangle, Ion, ImageryLayer, OpenStreetMapImageryProvider } from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import { AOI } from './core/aoi';

Ion.defaultAccessToken = ''; // ponytail: no Ion; OSM base until T01 terrain lands
const viewer = new Viewer('app', {
  baseLayer: new ImageryLayer(new OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' })),
  baseLayerPicker: false, geocoder: false, timeline: false, animation: false,
});
viewer.camera.setView({ destination: Rectangle.fromDegrees(AOI.west, AOI.south, AOI.east, AOI.north) });
(window as any).viewer = viewer;
