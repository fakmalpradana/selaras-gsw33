// Basemap as the bottom imagery layer; swapped when the theme changes.
// The mock-up asks for CARTO light_all / dark_all, but CARTO's public raster tiles now answer with a watermark tile
// ("API KEY REQUIRED") without a key, and no key is configured in this project. So the working default is OpenStreetMap
// standard tiles, toned per theme with Cesium's imagery adjustments (Malam = dimmed). Switching to CARTO later is one
// edit: set BASEMAP.url (a {s} URL) and CREDIT below.
import { Color, ImageryLayer, UrlTemplateImageryProvider, type Viewer } from 'cesium';
import type { ThemeName } from './theme';
import { cssVar } from './theme';

export const BASEMAP_CREDIT = '© OpenStreetMap contributors';
export const BASEMAP_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export interface BasemapTone { brightness: number; contrast: number; saturation: number; gamma: number }
/** Presentation-only toning so the flood raster, not the street map, carries the picture. */
export const BASEMAP_TONE: Record<ThemeName, BasemapTone> = {
  siang: { brightness: 1.04, contrast: 0.9, saturation: 0.35, gamma: 1 },
  malam: { brightness: 0.38, contrast: 1.05, saturation: 0.2, gamma: 1 },
};

export function createBasemapLayer(theme: ThemeName): ImageryLayer {
  const layer = new ImageryLayer(new UrlTemplateImageryProvider({ url: BASEMAP_URL, credit: BASEMAP_CREDIT, maximumLevel: 19 }));
  Object.assign(layer, BASEMAP_TONE[theme]);
  return layer;
}

/** Replace the bottom layer (index 0) and recolour the globe background to the theme's water tone. */
export function applyBasemap(viewer: Viewer, theme: ThemeName): void {
  const layers = viewer.imageryLayers;
  if (layers.length > 0) layers.remove(layers.get(0), true);
  layers.add(createBasemapLayer(theme), 0);
  const bg = cssVar('--s2');
  if (bg) {
    const c = Color.fromCssColorString(bg);
    viewer.scene.globe.baseColor = c;
    viewer.scene.backgroundColor = c;
  }
}
