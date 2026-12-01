// Pure decode of the building footprint files (contracts: buildings_geom.json / buildings_geom.bin / buildings_geom_idx.bin /
// buildings_meta.bin). Row order is identical to buildings_index.bin. No DOM, no Cesium.

export interface GeomHeader {
  count: number; lon0: number; lat0: number; vertex_count: number; tiles: string[];
  source?: string; status_footprint?: string; status_height?: string;
}

export interface BuildingsGeom {
  /** buildings_geom.json header (source and status_footprint / status_height). */
  header: GeomHeader;
  count: number;
  lon0: number;
  lat0: number;
  /** float32 (dlon, dlat) pairs in degrees relative to (lon0, lat0). */
  verts: Float32Array;
  /** vertex offsets, count + 1 entries: building i = vertices [offsets[i], offsets[i+1]). */
  offsets: Uint32Array;
  /** 0 BHM, 1 OHM, 2 DSM-DTM, 3 unknown. */
  heightSrc: Uint8Array;
  flags: Uint8Array;
  /** index into `tiles`. */
  tile: Uint16Array;
  tiles: string[];
  /** 1-based ordinal of the building within its own tile (rows in file order). */
  rowInTile: Uint32Array;
}

export const HEIGHT_SRC_LABEL = ['BHM', 'OHM', 'DSM−DTM', 'tidak tercatat'] as const;

export function parseGeom(h: GeomHeader, posBuf: ArrayBuffer, idxBuf: ArrayBuffer, metaBuf: ArrayBuffer): BuildingsGeom {
  const n = h.count;
  if (posBuf.byteLength !== h.vertex_count * 8) throw new Error(`ukuran buildings_geom.bin ${posBuf.byteLength} != ${h.vertex_count} x 8`);
  if (idxBuf.byteLength !== (n + 1) * 4) throw new Error(`ukuran buildings_geom_idx.bin ${idxBuf.byteLength} != ${n + 1} x 4`);
  if (metaBuf.byteLength !== n * 4) throw new Error(`ukuran buildings_meta.bin ${metaBuf.byteLength} != ${n} x 4`);
  const verts = new Float32Array(posBuf);
  const offsets = new Uint32Array(idxBuf);
  if (offsets[n] !== h.vertex_count) throw new Error('buildings_geom_idx.bin tidak konsisten dengan jumlah verteks');
  const dv = new DataView(metaBuf);
  const heightSrc = new Uint8Array(n), flags = new Uint8Array(n), tile = new Uint16Array(n), rowInTile = new Uint32Array(n);
  const seen = new Uint32Array(h.tiles.length + 1);
  for (let i = 0; i < n; i++) {
    heightSrc[i] = dv.getUint8(i * 4);
    flags[i] = dv.getUint8(i * 4 + 1);
    const t = dv.getUint16(i * 4 + 2, true);
    tile[i] = t;
    rowInTile[i] = ++seen[t < seen.length ? t : seen.length - 1];
  }
  return { header: h, count: n, lon0: h.lon0, lat0: h.lat0, verts, offsets, heightSrc, flags, tile, tiles: h.tiles, rowInTile };
}

/** Footprint exterior ring as flat [lon, lat, lon, lat, ...] degrees (closing vertex NOT repeated). */
export function footprintFlat(g: BuildingsGeom, i: number): number[] {
  const a = g.offsets[i], b = g.offsets[i + 1];
  const out = new Array<number>((b - a) * 2);
  for (let v = a, k = 0; v < b; v++, k += 2) { out[k] = g.lon0 + g.verts[v * 2]; out[k + 1] = g.lat0 + g.verts[v * 2 + 1]; }
  return out;
}

/** Closed [lon, lat] ring for GeoJSON. */
export function footprintRing(g: BuildingsGeom, i: number): [number, number][] {
  const f = footprintFlat(g, i);
  const ring: [number, number][] = [];
  for (let k = 0; k < f.length; k += 2) ring.push([f[k], f[k + 1]]);
  if (ring.length) ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

/** Area-weighted centroid (shoelace); falls back to the vertex mean for degenerate rings. [lon, lat]. */
export function footprintCentroid(g: BuildingsGeom, i: number): [number, number] {
  const a = g.offsets[i], b = g.offsets[i + 1];
  const n = b - a;
  if (n === 0) return [g.lon0, g.lat0];
  let A = 0, cx = 0, cy = 0, mx = 0, my = 0;
  for (let k = 0; k < n; k++) {
    const x0 = g.verts[(a + k) * 2], y0 = g.verts[(a + k) * 2 + 1];
    const m = a + ((k + 1) % n);
    const x1 = g.verts[m * 2], y1 = g.verts[m * 2 + 1];
    const c = x0 * y1 - x1 * y0;
    A += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c; mx += x0; my += y0;
  }
  if (Math.abs(A) < 1e-18) return [g.lon0 + mx / n, g.lat0 + my / n];
  return [g.lon0 + cx / (3 * A), g.lat0 + cy / (3 * A)];
}

/** Building id shown to the user: tile name + ordinal in that tile, e.g. "AH-27-C-123". */
export function buildingId(g: BuildingsGeom, i: number): string {
  return `${g.tiles[g.tile[i]] ?? '?'}-${g.rowInTile[i]}`;
}

/** Height in metres from height_dm (-1 = unknown); null when unknown. */
export function heightM(heightDm: number): number | null {
  return heightDm > 0 ? heightDm / 10 : null;
}
