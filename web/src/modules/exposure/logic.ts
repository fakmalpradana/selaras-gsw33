// Pure logic for the exposure module (METHODS §5). No DOM, no Cesium; shared by the flood worker and the UI.
import { gridToLonLat, type Bounds, type LonLat } from '../gsw/logic';

export interface PackedField { name: string; dtype: string; nodata?: number }

type Column = Uint8Array | Int16Array | Uint16Array | Uint32Array | Int32Array | Float32Array;
export type Columns = Record<string, Column>;

const SIZE: Record<string, number> = { uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4 };

/** Bytes per row of a row-packed little-endian layout (no padding). */
export function rowBytes(fields: readonly PackedField[]): number {
  return fields.reduce((s, f) => {
    const n = SIZE[f.dtype];
    if (n === undefined) throw new Error(`dtype tidak didukung: ${f.dtype}`);
    return s + n;
  }, 0);
}

/** Unpack a row-packed little-endian buffer into one typed column per field (layout from the JSON header). */
export function parsePacked(buf: ArrayBuffer, fields: readonly PackedField[], count: number): Columns {
  const rb = rowBytes(fields);
  if (buf.byteLength !== rb * count) throw new Error(`ukuran biner ${buf.byteLength} != ${count} x ${rb} byte`);
  const dv = new DataView(buf);
  const out: Columns = {};
  for (const f of fields) {
    out[f.name] = f.dtype === 'uint8' ? new Uint8Array(count) : f.dtype === 'int16' ? new Int16Array(count)
      : f.dtype === 'uint16' ? new Uint16Array(count) : f.dtype === 'int32' ? new Int32Array(count)
        : f.dtype === 'uint32' ? new Uint32Array(count) : new Float32Array(count);
  }
  let off = 0;
  const offs = fields.map((f) => { const o = off; off += SIZE[f.dtype]; return o; });
  for (let i = 0; i < count; i++) {
    const base = i * rb;
    fields.forEach((f, k) => {
      const p = base + offs[k];
      const c = out[f.name] as any;
      switch (f.dtype) {
        case 'uint8': c[i] = dv.getUint8(p); break;
        case 'int16': c[i] = dv.getInt16(p, true); break;
        case 'uint16': c[i] = dv.getUint16(p, true); break;
        case 'int32': c[i] = dv.getInt32(p, true); break;
        case 'uint32': c[i] = dv.getUint32(p, true); break;
        default: c[i] = dv.getFloat32(p, true);
      }
    });
  }
  return out;
}

export interface BuildingsData {
  count: number;
  cell: Uint32Array;
  popShare: Float32Array;
  kel: Uint16Array;
}

/** buildings_index.bin (cell u4, pop_share f4, kel u2 per buildings_index.json). */
export function parseBuildingsIndex(buf: ArrayBuffer, count: number): BuildingsData {
  const c = parsePacked(buf, [{ name: 'cell', dtype: 'uint32' }, { name: 'pop_share', dtype: 'float32' }, { name: 'kel', dtype: 'uint16' }], count);
  return { count, cell: c.cell as Uint32Array, popShare: c.pop_share as Float32Array, kel: c.kel as Uint16Array };
}

export interface BuildingsAttrs {
  z0Cm: Int16Array;
  vMm: Int16Array;
  areaM2: Float32Array;
  heightDm: Int16Array;
}

/** buildings_attrs.bin; field list comes from `attrs_sidecar.fields` of buildings_index.json. */
export function parseBuildingsAttrs(buf: ArrayBuffer, fields: readonly PackedField[], count: number): BuildingsAttrs {
  const c = parsePacked(buf, fields, count);
  return { z0Cm: c.z0_cm as Int16Array, vMm: c.v_mm as Int16Array, areaM2: c.area_m2 as Float32Array, heightDm: c.height_dm as Int16Array };
}

/** METHODS §5 classes: <0,3 m ; 0,3–1 m ; >1 m. */
export type DepthClass = 0 | 1 | 2;
export interface ClassCounts { lt03: number; m03to1: number; gt1: number; total: number }

/** Class of a WET depth (cm, integer, > 0). 30 cm is in "0,3–1 m", 100 cm is still "0,3–1 m" (">1 m" means strictly more). */
export function depthClassOf(depthCm: number): DepthClass {
  return depthCm < 30 ? 0 : depthCm <= 100 ? 1 : 2;
}

export interface BuildingsResult { counts: ClassCounts; wetIdx: Uint32Array }

/**
 * Wet iff d > 0 at the centroid cell (METHODS §5; depth grid from runFlood has d >= 1 on every wet cell).
 * Returns counts per class and the indices (into the buildings arrays) of all wet buildings.
 */
export function classifyBuildings(cell: Uint32Array, depth: Int16Array): BuildingsResult {
  const counts: ClassCounts = { lt03: 0, m03to1: 0, gt1: 0, total: 0 };
  let n = 0;
  const tmp = new Uint32Array(cell.length);
  for (let i = 0; i < cell.length; i++) {
    const c = cell[i];
    if (c >= depth.length) continue;
    const d = depth[c];
    if (d <= 0) continue;
    const k = depthClassOf(d);
    if (k === 0) counts.lt03++; else if (k === 1) counts.m03to1++; else counts.gt1++;
    tmp[n++] = i;
  }
  counts.total = n;
  return { counts, wetIdx: tmp.slice(0, n) };
}

export interface PopulationRow { kel_id: number; name: string; pop: number; year: number; source: string }

/**
 * Exposed population (METHODS §5): sum over wet buildings of pop_share x pop(kel) x aoi_area_frac(kel).
 * kel 0 (outside known kelurahan) and kelurahan without population row contribute nothing.
 */
export function exposedPopulation(
  wetIdx: Uint32Array, popShare: Float32Array, kel: Uint16Array,
  popByKel: ReadonlyMap<number, number>, aoiFracByKel: ReadonlyMap<number, number>,
): number {
  let sum = 0;
  for (let j = 0; j < wetIdx.length; j++) {
    const i = wetIdx[j];
    const k = kel[i];
    if (k === 0) continue;
    const pop = popByKel.get(k);
    if (pop === undefined) continue;
    sum += popShare[i] * pop * (aoiFracByKel.get(k) ?? 0);
  }
  return sum;
}

/** Cell index -> lon/lat of the cell centre, with the same affine grid<->lon/lat mapping used by the flood layer and GSW. */
export function cellCentreLonLat(cell: number, b: Bounds, W: number, H: number): LonLat {
  const col = cell % W;
  const row = (cell - col) / W;
  return gridToLonLat(col + 0.5, row + 0.5, b, W, H);
}

/**
 * Per-kelurahan wet-building counts by depth class from the wet building indices of one run.
 * Layout: out[kel*3 + class] (class 0 = <0,3 m, 1 = 0,3-1 m, 2 = >1 m); `slots` = max kel id + 1 (kel 0 = outside known kelurahan).
 */
export function kelClassCounts(wetIdx: Uint32Array, cell: Uint32Array, kel: Uint16Array, depth: Int16Array, slots: number): Uint32Array {
  const out = new Uint32Array(slots * 3);
  for (let j = 0; j < wetIdx.length; j++) {
    const i = wetIdx[j];
    const k = kel[i];
    if (k >= slots) continue;
    out[k * 3 + depthClassOf(depth[cell[i]])]++;
  }
  return out;
}

/** Number of buildings per kelurahan id (length = slots). */
export function buildingsPerKel(kel: Uint16Array, slots: number): Uint32Array {
  const out = new Uint32Array(slots);
  for (let i = 0; i < kel.length; i++) if (kel[i] < slots) out[kel[i]]++;
  return out;
}
