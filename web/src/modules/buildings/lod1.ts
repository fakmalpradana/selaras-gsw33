// LOD1 buildings: one batched Cesium Primitive (optionally split into spatial chunks), one GeometryInstance per footprint,
// extruded to height_dm / 10 from the ellipsoid (no terrain). Unknown height = flat polygon (no invented value).
// Colours: dry = neutral theme tint; wet = class colour of the building's `cell` (building ramp --bld-1..3, distinct from the blue flood raster).
// Updates touch only buildings whose class changed (diff against the previous classes).
import {
  BoundingSphere, Cartesian3, Color, ColorGeometryInstanceAttribute, GeometryInstance, HeadingPitchRange, PerInstanceColorAppearance,
  PolygonGeometry, PolygonHierarchy, Primitive, ShowGeometryInstanceAttribute, type Viewer,
} from 'cesium';
import type { ExposurePanel } from '../../ui/layout';
import { themeColors } from '../../ui/theme';
import { depthClassOf, type BuildingsAttrs } from '../exposure/logic';
import { floodOpacity } from '../rob/opacity';
import { buildingId, footprintCentroid, footprintFlat, type BuildingsGeom } from './geom';

/** Buildings are drawn only below this camera height (m); keeps the far view light. */
export const LOD1_MAX_CAMERA_M = 15000;

// Display codes per building.
const DRY = 0, WET0 = 1, SELECTED = 4, DRY_NOH = 5;
const reduced = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export interface Lod1Stats { instances: number; chunks: number; instanceMs: number; readyMs: number; heapMB: number | null }

export interface Lod1Controller {
  /** Feed a finished flood run; returns the number of wet buildings (class > 0) of this run. */
  update(depth: Int16Array): number;
  select(i: number | null): void;
  selected(): number | null;
  flyTo(i: number): void;
  /** Building index of a Cesium pick result, or null. */
  pickIndex(picked: unknown): number | null;
  /** Wet class of building i for the last run: -1 dry, 0..2 depth class; null before any run. */
  classOf(i: number): -1 | 0 | 1 | 2 | null;
  refreshTheme(): void;
  stats(): Lod1Stats | null;
}

const mix = (a: Color, b: Color, t: number): Color => new Color(a.red + (b.red - a.red) * t, a.green + (b.green - a.green) * t, a.blue + (b.blue - a.blue) * t, 1);
const u8 = (c: Color): Uint8Array => Uint8Array.from([Math.round(c.red * 255), Math.round(c.green * 255), Math.round(c.blue * 255), 255]);

function palette(): Uint8Array[] {
  const t = themeColors();
  const css = (v: string): Color => Color.fromCssColorString(v || '#888888');
  const dry = mix(css(t.surface2), css(t.muted), 0.3); // light neutral; lighting shades the walls
  const dryNoH = mix(css(t.muted), css(t.ink), 0.55); // darker, outline-like: footprint only
  // Wet: the building ramp (--bld-1..3), distinct from the blue flood raster underneath.
  return [u8(dry), ...t.bld.map((d) => u8(css(d))), u8(css(t.accent)), u8(dryNoH)];
}

export function initLod1(viewer: Viewer, panel: ExposurePanel, geom: BuildingsGeom, cell: Uint32Array, attrs: BuildingsAttrs | null): Lod1Controller {
  const n = geom.count;
  const heightDm = attrs?.heightDm ?? new Int16Array(n).fill(-1);
  const scene = viewer.scene;
  let colors = palette();
  let prims: Primitive[] = [];
  let chunkOf: Uint16Array | null = null;
  let building = false, ready = false;
  let stats: Lod1Stats | null = null;
  let lastDepth: Int16Array | null = null;
  const cur = new Int8Array(n).fill(-1); // displayed code; -1 = never written (instances start as "dry")
  const shown = new Uint8Array(n).fill(1);
  const cls = new Int8Array(n).fill(-1); // wet class of the last run (-1 dry)
  let sel: number | null = null;
  let dirty = true;
  let wasVisible = false;

  const chunkSize = Number(new URLSearchParams(location.search).get('lod1chunk')) || Infinity;
  const nChunksFor = (): number[][] => {
    if (!Number.isFinite(chunkSize)) return [Array.from({ length: n }, (_v, i) => i)];
    const byTile = new Map<number, number[]>();
    for (let i = 0; i < n; i++) { const a = byTile.get(geom.tile[i]) ?? []; a.push(i); byTile.set(geom.tile[i], a); }
    const out: number[][] = []; let acc: number[] = [];
    for (const [, l] of [...byTile].sort((a, b) => a[0] - b[0])) { acc = acc.concat(l); if (acc.length >= chunkSize) { out.push(acc); acc = []; } }
    if (acc.length) out.push(acc);
    return out;
  };

  function build(): void {
    if (building || ready) return;
    building = true;
    panel.setLod1Status(`Membangun ${n.toLocaleString('id-ID')} bangunan…`);
    // Yield one frame so the status text paints before the (synchronous) instance creation.
    requestAnimationFrame(() => window.setTimeout(() => {
      const t0 = performance.now();
      const heap0 = (performance as any).memory?.usedJSHeapSize as number | undefined;
      const groups = nChunksFor();
      chunkOf = new Uint16Array(n);
      const appearance = () => new PerInstanceColorAppearance({ flat: false, translucent: false, closed: true });
      prims = groups.map((g, k) => {
        const inst: GeometryInstance[] = [];
        for (const i of g) {
          chunkOf![i] = k;
          const h = heightDm[i] > 0 ? heightDm[i] / 10 : null;
          inst.push(new GeometryInstance({
            geometry: new PolygonGeometry({
              polygonHierarchy: new PolygonHierarchy(Cartesian3.fromDegreesArray(footprintFlat(geom, i))),
              // Unknown height: a flat footprint lifted 0.2 m so it does not z-fight with the ellipsoid. Display only, not data.
              height: h !== null ? 0 : 0.2, ...(h !== null ? { extrudedHeight: h, closeBottom: false } : {}),
              vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
            }),
            id: i,
            attributes: { color: new ColorGeometryInstanceAttribute(colors[heightDm[i] > 0 ? DRY : DRY_NOH][0] / 255, colors[heightDm[i] > 0 ? DRY : DRY_NOH][1] / 255, colors[heightDm[i] > 0 ? DRY : DRY_NOH][2] / 255, 1), show: new ShowGeometryInstanceAttribute(true) },
          }));
          cur[i] = heightDm[i] > 0 ? DRY : DRY_NOH;
        }
        return scene.primitives.add(new Primitive({ geometryInstances: inst, appearance: appearance(), asynchronous: true, allowPicking: true, show: false })) as Primitive;
      });
      const instanceMs = performance.now() - t0;
      const onFrame = (): void => {
        if (!prims.every((p) => p.ready)) return;
        scene.postRender.removeEventListener(onFrame);
        ready = true; building = false;
        const heap1 = (performance as any).memory?.usedJSHeapSize as number | undefined;
        stats = { instances: n, chunks: prims.length, instanceMs: Math.round(instanceMs), readyMs: Math.round(performance.now() - t0), heapMB: heap0 !== undefined && heap1 !== undefined ? Math.round((heap1 - heap0) / 1048576) : null };
        (window as any).__lod1Stats = stats;
        dirty = true; wasVisible = false;
        applyVisibility();
      };
      scene.postRender.addEventListener(onFrame);
    }, 0));
  }

  const cameraLow = (): boolean => viewer.camera.positionCartographic.height < LOD1_MAX_CAMERA_M;
  const wantVisible = (): boolean => panel.toggle.checked && ready && cameraLow();

  function codeOf(i: number): number {
    if (i === sel) return SELECTED;
    return cls[i] >= 0 ? WET0 + cls[i] : heightDm[i] > 0 ? DRY : DRY_NOH;
  }
  function write(i: number, code: number): void {
    const a = prims[chunkOf![i]].getGeometryInstanceAttributes(i);
    if (!a) return;
    if (cur[i] !== code) { a.color = colors[code]; cur[i] = code; }
    const sh = !panel.wetOnly.checked || cls[i] >= 0 || i === sel ? 1 : 0;
    if (shown[i] !== sh) { a.show = [sh]; shown[i] = sh; }
  }

  /** Bring every building to the state implied by `cls`, writing only buildings that differ from what is displayed. */
  function sync(): void {
    if (!ready || !chunkOf) return;
    const wet = panel.wetOnly.checked;
    for (let i = 0; i < n; i++) {
      const code = codeOf(i);
      const sh = !wet || cls[i] >= 0 || i === sel ? 1 : 0;
      if (cur[i] !== code || shown[i] !== sh) write(i, code);
    }
    dirty = false;
  }

  function applyVisibility(): void {
    const v = wantVisible();
    for (const p of prims) p.show = v;
    floodOpacity.set(v ? 0.55 : 1);
    if (v && (dirty || !wasVisible)) sync();
    wasVisible = v;
    panel.setLod1Status(!panel.toggle.checked ? 'Tampil saat kamera lebih rendah dari sekitar 15 km. Tapak Nyata, tinggi Indikatif.'
      : !ready ? `Membangun ${n.toLocaleString('id-ID')} bangunan…`
        : v ? `${n.toLocaleString('id-ID')} bangunan; tapak Nyata, tinggi Indikatif${stats ? ` (dibangun ${(stats.readyMs / 1000).toFixed(1)} dtk)` : ''}.`
          : 'Dekatkan kamera (di bawah sekitar 15 km) untuk melihat bangunan.');
    scene.requestRender();
  }

  (window as any).__lod1Prims = (): Primitive[] => prims;
  (window as any).__lod1Codes = (): number[] => { const h = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < n; i++) if (cur[i] >= 0) h[cur[i]]++; return h; };
  panel.toggle.addEventListener('change', () => { if (panel.toggle.checked && !ready) build(); applyVisibility(); });
  panel.wetOnly.addEventListener('change', () => { dirty = true; applyVisibility(); });
  let lastLow = false;
  scene.preRender.addEventListener(() => {
    if (!ready) return;
    const low = cameraLow();
    if (low !== lastLow) { lastLow = low; applyVisibility(); }
  });

  function setSel(i: number | null): void {
    if (i === sel) return;
    const old = sel; sel = i;
    if (!ready || !wasVisible) { dirty = true; return; }
    if (old !== null) write(old, codeOf(old));
    if (i !== null) write(i, codeOf(i));
  }

  return {
    update(depth) {
      const t0 = performance.now();
      lastDepth = depth;
      let wet = 0;
      for (let i = 0; i < n; i++) {
        const c = cell[i];
        const d = c < depth.length ? depth[c] : 0;
        const k = d > 0 ? depthClassOf(d) : -1;
        cls[i] = k;
        if (k >= 0) wet++;
      }
      // Diff against what is displayed; skipped while hidden (the next show re-syncs).
      if (ready && wantVisible()) sync(); else dirty = true;
      (window as any).__lod1UpdateMs = Math.round((performance.now() - t0) * 10) / 10;
      return wet;
    },
    select(i) {
      if (i !== null && !panel.toggle.checked) { panel.toggle.checked = true; panel.toggle.dispatchEvent(new Event('change')); }
      setSel(i);
    },
    selected: () => sel,
    flyTo(i) {
      const [lon, lat] = footprintCentroid(geom, i);
      const h = heightDm[i] > 0 ? heightDm[i] / 10 : 0;
      viewer.camera.flyToBoundingSphere(new BoundingSphere(Cartesian3.fromDegrees(lon, lat, h / 2), 20), {
        offset: new HeadingPitchRange(0, -0.7, 220), duration: reduced() ? 0 : 1.4,
      });
    },
    pickIndex(picked) {
      const p = picked as { primitive?: Primitive; id?: unknown } | undefined;
      return p && typeof p.id === 'number' && p.primitive && prims.includes(p.primitive) ? p.id : null;
    },
    classOf: (i) => (lastDepth ? (cls[i] as -1 | 0 | 1 | 2) : null),
    refreshTheme() {
      colors = palette();
      if (!ready) return;
      cur.fill(-1); dirty = true;
      if (wasVisible) sync();
    },
    stats: () => stats,
  };
}

export { buildingId };
