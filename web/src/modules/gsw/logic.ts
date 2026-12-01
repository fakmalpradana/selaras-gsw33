// Pure logic for the GSW module: polyline rasterisation, structure inputs, indicators, GeoJSON export.
// No DOM, no Cesium. Equations come from core/projections (METHODS §3); nothing is re-implemented here.
import type { StructureInput } from '../../core/hydro';
import { crestHeight, defaultSettleMPerYr, freeboard, settleMmToMPerYr, type StructureParams } from '../../core/projections';
import type { StructureState } from '../../state';

export interface Bounds { west: number; east: number; south: number; north: number }
export type LonLat = [number, number];
export type SegStatus = 'Nyata' | 'Indikatif' | 'Sintetis';

/** Geometry-side record of one segment (parameters live in state.structures). */
export interface Segment {
  id: string;
  kind: 'ncicd' | 'gsw33';
  segment: number;
  status: SegStatus;
  coords: LonLat[];
  /** Raster width (m) from structures.geojson; the line itself is rasterised as 1 cell wide. */
  widthM: number;
  /** true = drawn in this session (status Sintetis). */
  drawn: boolean;
  /** Grid cell path (flat row*W+col), 4-connected. */
  cells: Uint32Array;
}

/**
 * lon/lat -> fractional (col,row) with the SAME affine approximation rob uses to drape the grid on the AOI
 * rectangle (no proj4 in the project): col = (lon-west)/(east-west)*W, row = (north-lat)/(north-south)*H.
 * Skew vs true EPSG:32748 is up to ~1 cell (10 m) across the AOI; walls and flood layer stay mutually consistent.
 */
export function lonLatToGrid(p: LonLat, b: Bounds, W: number, H: number): [number, number] {
  return [((p[0] - b.west) / (b.east - b.west)) * W, ((b.north - p[1]) / (b.north - b.south)) * H];
}

/** Inverse of lonLatToGrid for fractional grid coordinates. */
export function gridToLonLat(col: number, row: number, b: Bounds, W: number, H: number): LonLat {
  return [b.west + (col / W) * (b.east - b.west), b.north - (row / H) * (b.north - b.south)];
}

/**
 * Rasterise a polyline to a 4-connected cell path (METHODS §4 / T06: no diagonal-only steps, so the 8-neighbour
 * flood fill cannot leak through the wall). Grid traversal (Amanatides-Woo) moves exactly one cell in x OR y per
 * step. Cells outside the grid are skipped. Consecutive duplicates are removed; the path may revisit a cell if the
 * polyline self-crosses.
 */
export function rasterizePolyline(coords: readonly LonLat[], b: Bounds, W: number, H: number): number[] {
  const out: number[] = [];
  // Guard: any non-finite coordinate or grid size makes the traversal ill-defined (and could loop): return nothing.
  if (!Number.isFinite(W) || !Number.isFinite(H) || W <= 0 || H <= 0 || coords.some((c) => !c || !Number.isFinite(c[0]) || !Number.isFinite(c[1]))) return out;
  const emit = (cx: number, cy: number): void => {
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) return;
    const idx = cy * W + cx;
    if (out.length === 0 || out[out.length - 1] !== idx) out.push(idx);
  };
  const pts = coords.map((c) => lonLatToGrid(c, b, W, H));
  if (pts.length === 1) emit(Math.floor(pts[0][0]), Math.floor(pts[0][1]));
  for (let k = 0; k + 1 < pts.length; k++) {
    const [x0, y0] = pts[k];
    const [x1, y1] = pts[k + 1];
    let cx = Math.floor(x0);
    let cy = Math.floor(y0);
    const ex = Math.floor(x1);
    const ey = Math.floor(y1);
    emit(cx, cy);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const sx = dx > 0 ? 1 : -1;
    const sy = dy > 0 ? 1 : -1;
    const tDx = dx !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
    let tx = dx > 0 ? (cx + 1 - x0) / dx : dx < 0 ? (x0 - cx) / -dx : Infinity;
    let ty = dy > 0 ? (cy + 1 - y0) / dy : dy < 0 ? (y0 - cy) / -dy : Infinity;
    // Exactly |ex-cx|+|ey-cy| steps; once one axis is done the other axis is forced, so float noise cannot overshoot.
    while (cx !== ex || cy !== ey) {
      if (cy === ey || (cx !== ex && tx < ty)) { cx += sx; tx += tDx; } else { cy += sy; ty += tDy; }
      emit(cx, cy);
    }
  }
  return out;
}

/** true iff every consecutive pair of the path shares an edge (|dx|+|dy| = 1). */
export function isFourConnected(path: ArrayLike<number>, W: number): boolean {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const c = path[i];
    const dx = Math.abs((a % W) - (c % W));
    const dy = Math.abs(Math.floor(a / W) - Math.floor(c / W));
    if (dx + dy !== 1) return false;
  }
  return true;
}

/** Complete = active and both crest0 and end year entered (no invented defaults; METHODS §3). */
export function isComplete(st: StructureState): boolean {
  return st.active && st.crest0_m !== null && st.end_year !== null;
}

/** Why a segment is inactive, in Indonesian ('' when it is complete). */
export function incompleteReason(st: StructureState): string {
  if (!st.active) return 'Nonaktif (dimatikan pengguna)';
  const miss: string[] = [];
  if (st.crest0_m === null) miss.push('tinggi puncak');
  if (st.end_year === null) miss.push('tahun selesai');
  return miss.length ? `Belum aktif: isi ${miss.join(' dan ')}` : '';
}

/** Default settlement (METHODS §3): mean InSAR v over the segment cells. validCells = cells with non-nodata v. */
export function settlementDefault(cells: ArrayLike<number>, vel: Int16Array): { mPerYr: number; validCells: number } {
  let valid = 0;
  for (let i = 0; i < cells.length; i++) if (vel[cells[i]] !== -32768) valid++;
  return { mPerYr: defaultSettleMPerYr(cells, vel), validCells: valid };
}

/** StructureState + cells -> StructureParams (METHODS §3). Returns null when the segment is incomplete. */
export function toParams(st: StructureState, cells: ArrayLike<number>, vel: Int16Array): StructureParams | null {
  if (!isComplete(st)) return null;
  const settle = typeof st.settlement === 'number' ? settleMmToMPerYr(st.settlement) : settlementDefault(cells, vel).mPerYr;
  const hasRaise = st.dH !== null && st.dH !== 0 && st.t_r !== null;
  return {
    crest0M: st.crest0_m as number,
    settleMPerYr: settle,
    endYear: st.end_year as number,
    raiseM: hasRaise ? (st.dH as number) : 0,
    raiseYear: hasRaise ? (st.t_r as number) : undefined,
  };
}

/** Active complete segments as worker input. Order follows `segments`. */
export function buildStructureInputs(
  segments: readonly Segment[], states: Record<string, StructureState>, vel: Int16Array,
): StructureInput[] {
  const out: StructureInput[] = [];
  for (const seg of segments) {
    const st = states[seg.id];
    if (!st || seg.cells.length === 0) continue;
    const params = toParams(st, seg.cells, vel);
    if (params) out.push({ id: seg.id, cells: seg.cells, params });
  }
  return out;
}

/** Cache key of the structure set: ids, cells signature and all parameters that affect the flood result. */
export function structuresKey(inputs: readonly StructureInput[]): string {
  return inputs.map((s) => {
    let h = 0;
    for (let i = 0; i < s.cells.length; i++) h = (Math.imul(h, 31) + s.cells[i]) | 0;
    const p = s.params;
    return [s.id, s.cells.length, h, p.crest0M, p.settleMPerYr, p.endYear, p.raiseM ?? 0, p.raiseYear ?? ''].join(':');
  }).join(';');
}

export interface SegIndicator {
  /** Minimum freeboard (m) over the years where the segment is complete (t >= e_k); null if never complete. */
  minFreeboardM: number | null;
  minFreeboardYear: number | null;
  /** First year with F < 0 (overtopped, still water); null if none in range. */
  firstOvertopYear: number | null;
}

/** Freeboard summary over [y0,y1] with yearly steps. wlAt(t) = WL(t) of the active scenario (METHODS §1). */
export function segmentIndicator(p: StructureParams, wlAt: (t: number) => number, y0 = 2026, y1 = 2100): SegIndicator {
  let min: number | null = null;
  let minYear: number | null = null;
  let first: number | null = null;
  for (let t = y0; t <= y1; t++) {
    const f = freeboard(p, t, wlAt(t));
    if (f === null) continue;
    if (min === null || f < min) { min = f; minYear = t; }
    if (first === null && f < 0) first = t;
  }
  return { minFreeboardM: min, minFreeboardYear: minYear, firstOvertopYear: first };
}

/** Wall display state at year t for a given WL: used by the Cesium layer. */
export type WallPhase = 'incomplete' | 'planned' | 'ok' | 'overtopped';
export function wallPhase(st: StructureState, p: StructureParams | null, t: number, wlM: number): WallPhase {
  if (!p) return 'incomplete';
  const c = crestHeight(p, t);
  if (c === null) return 'planned';
  return c < wlM ? 'overtopped' : 'ok';
}

/** Next free `gsw33-NN` id (contract pattern ^(ncicd|gsw33)-[0-9]{2}$). */
export function nextSegmentId(existing: Iterable<string>): { id: string; segment: number } {
  const used = new Set(existing);
  for (let n = 1; n <= 99; n++) {
    const id = `gsw33-${String(n).padStart(2, '0')}`;
    if (!used.has(id)) return { id, segment: n };
  }
  throw new Error('nextSegmentId: all 99 ids used');
}

export interface ExportFeature {
  type: 'Feature';
  geometry: { type: 'LineString'; coordinates: LonLat[] };
  properties: Record<string, unknown>;
}

/**
 * structures.geojson (contract §4) for the drawn segments. status = the segment's own status (drawn = "Sintetis"),
 * plus the extra property `drawn_in_app: true`. Numbers the user did not
 * enter stay null (contract allows null only for crest0_m; QGIS refinement must fill years before validation).
 * width_m = raster cell size (the line is rasterised 1 cell wide), not a design value.
 */
export function toStructuresGeoJSON(
  segments: readonly Segment[], states: Record<string, StructureState>, cellM: number,
): { type: 'FeatureCollection'; features: ExportFeature[] } {
  const features: ExportFeature[] = [];
  for (const seg of segments) {
    if (!seg.drawn) continue;
    const st = states[seg.id];
    if (!st) continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: seg.coords.map((c) => [c[0], c[1]] as LonLat) },
      properties: {
        id: seg.id, kind: seg.kind, segment: seg.segment, status: seg.status, drawn_in_app: true,
        crest0_m: st.crest0_m, start_year: st.start_year, end_year: st.end_year,
        settlement: typeof st.settlement === 'number' ? st.settlement : 'local',
        width_m: cellM,
        ...(st.dH !== null && st.t_r !== null ? { raise_m: st.dH, raise_year: st.t_r } : {}),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Validate an uploaded structures FeatureCollection beyond the JSON schema: every line has >= 2 points, every
 * coordinate is a pair of finite numbers inside the AOI bbox, ids are unique in the file and not already in use.
 * Returns an Indonesian error message, or null when acceptable (then nothing is rejected).
 */
export function validateStructureUpload(fc: { features?: unknown }, b: Bounds, existingIds: Iterable<string>): string | null {
  const feats = Array.isArray(fc.features) ? fc.features as any[] : [];
  if (!feats.length) return 'Berkas tidak berisi ruas.';
  const used = new Set(existingIds);
  for (const ft of feats) {
    const id = ft?.properties?.id;
    const coords = ft?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return `Ruas ${id ?? '?'}: garis butuh minimal 2 titik.`;
    for (const c of coords) {
      if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return `Ruas ${id ?? '?'}: ada koordinat yang bukan pasangan angka terhingga.`;
      if (c[0] < b.west || c[0] > b.east || c[1] < b.south || c[1] > b.north) return `Ruas ${id ?? '?'}: koordinat di luar wilayah studi (AOI).`;
    }
    if (used.has(id)) return `ID ruas ${id} sudah dipakai; ubah ID di berkas atau hapus ruas yang ada. Tidak ada ruas yang dimuat.`;
    used.add(id);
  }
  return null;
}
