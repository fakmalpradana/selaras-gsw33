// "Batas AOI" layer: dashed outline of the computable area (aoi_boundary.geojson) + a light dim mask outside it.
// The outline is emphasised (thicker, accent colour) while the GSW draw tool is active.
import { Cartesian3, Color, ColorMaterialProperty, PolygonHierarchy, PolylineDashMaterialProperty, type Entity, type Viewer } from 'cesium';
import { AOI } from '../../core/aoi';
import type { Assets } from '../../core/loader';
import type { LayerToggles } from '../../ui/layout';
import { mapMode } from '../../ui/mode';
import { getTheme, themeColors } from '../../ui/theme';

const MARGIN_DEG = 1.5; // mask rectangle extends this far beyond the AOI bbox (covers any zoom-out)
const toCart = (ring: [number, number][]): Cartesian3[] => Cartesian3.fromDegreesArray(ring.flatMap((p) => [p[0], p[1]]));

export function initAoi(viewer: Viewer, ui: LayerToggles, assets: Assets): { refreshTheme(): void } {
  const b = assets.aoiBoundary;
  if (!b) return { refreshTheme() { /* no boundary file */ } };
  ui.reveal('aoi'); ui.setAoiStatus(b.status);
  let emphasised = false;

  // Mask = big rectangle with every AOI part as a hole; each part's own holes are islands of the mask.
  const outer: [number, number][] = [
    [AOI.west - MARGIN_DEG, AOI.south - MARGIN_DEG], [AOI.east + MARGIN_DEG, AOI.south - MARGIN_DEG],
    [AOI.east + MARGIN_DEG, AOI.north + MARGIN_DEG], [AOI.west - MARGIN_DEG, AOI.north + MARGIN_DEG],
  ];
  const aoiHoles = b.parts.map(([ext, ...holes]) => new PolygonHierarchy(toCart(ext.slice(0, -1)), holes.map((h) => new PolygonHierarchy(toCart(h.slice(0, -1))))));
  const mask = viewer.entities.add({ id: 'selaras-aoi-mask', polygon: { hierarchy: new PolygonHierarchy(toCart(outer), aoiHoles), material: new ColorMaterialProperty(Color.TRANSPARENT) } });
  const lines: Entity[] = b.rings.map((r, k) => viewer.entities.add({
    id: `selaras-aoi-line-${k}`, polyline: { positions: toCart(r), width: 2, material: new PolylineDashMaterialProperty({ color: Color.BLACK, dashLength: 14 }) },
  }));

  function style(): void {
    const c = themeColors();
    const malam = getTheme() === 'malam';
    // Siang: ink veil; Malam: the (dark) surface colour as veil, so "outside" is dimmer in both themes.
    mask.polygon!.material = new ColorMaterialProperty(Color.fromCssColorString(malam ? c.surface0 : c.ink).withAlpha(malam ? 0.5 : 0.16)) as never;
    const col = Color.fromCssColorString(emphasised ? c.accent : c.ink);
    for (const l of lines) {
      l.polyline!.width = (emphasised ? 4 : 2) as never;
      l.polyline!.material = new PolylineDashMaterialProperty({ color: col, gapColor: Color.fromCssColorString(c.muted).withAlpha(0.25), dashLength: emphasised ? 18 : 14 }) as never;
    }
    viewer.scene.requestRender();
  }
  function show(): void { const on = ui.aoi.checked; mask.show = on; for (const l of lines) l.show = on; viewer.scene.requestRender(); }
  ui.aoi.addEventListener('change', show);
  mapMode.subscribe((name, on) => { if (name === 'draw') { emphasised = on; style(); } });
  style(); show();
  return { refreshTheme: style };
}
