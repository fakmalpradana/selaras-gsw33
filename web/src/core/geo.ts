// Geometry helpers: planar point-in-polygon, closed-form transverse Mercator (UTM 48S, EPSG:32748) and the one shared
// lon/lat <-> grid-cell mapping used by every module (flood raster, buildings, inspector, GSW, profile).
export type Pt = [number, number];
export type Ring = Pt[];

/** Ray casting. Points exactly on an edge may fall either way; that is irrelevant at this use (clicked map points). */
export function pointInRing(p: Pt, ring: readonly Pt[]): boolean {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** One polygon: rings[0] = exterior, rings[1..] = holes (GeoJSON polygon). */
export function pointInPolygon(p: Pt, rings: readonly Ring[]): boolean {
  if (!rings.length || !pointInRing(p, rings[0])) return false;
  for (let k = 1; k < rings.length; k++) if (pointInRing(p, rings[k])) return false;
  return true;
}

export interface AoiBoundary {
  /** Polygon parts; each part = [exterior, ...holes]. */
  parts: Ring[][];
  /** Flat list of all rings (outlines). */
  rings: Ring[];
  name: string;
  status: 'Nyata' | 'Indikatif' | 'Sintetis';
  rule: string;
}

/** Inside any part and outside every hole of that part (MultiPolygon). */
export function pointInParts(p: Pt, parts: readonly (readonly Ring[])[]): boolean {
  return parts.some((rings) => pointInPolygon(p, rings));
}

/** Parse aoi_boundary.geojson (first feature, Polygon or MultiPolygon). Returns null when the shape is not recognised. */
export function parseAoiBoundary(obj: unknown): AoiBoundary | null {
  const f = (obj as { features?: any[] } | null)?.features?.[0];
  const g = f?.geometry;
  const parts: Ring[][] | null = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : null;
  const okRing = (r: unknown): boolean => Array.isArray(r) && r.length >= 4;
  if (!Array.isArray(parts) || !parts.length || !parts.every((pt) => Array.isArray(pt) && pt.length > 0 && pt.every(okRing))) return null;
  const st = f.properties?.status;
  return {
    parts, rings: parts.flat(),
    name: String(f.properties?.name ?? 'Batas AOI prototipe'),
    status: st === 'Nyata' || st === 'Indikatif' || st === 'Sintetis' ? st : 'Indikatif',
    rule: String(f.properties?.rule ?? ''),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Transverse Mercator, WGS84, UTM zone 48 south: k0 = 0.9996, lon0 = 105 E, FE = 500000, FN = 10000000.
// Krueger n-series to 6th order (Karney 2011): nanometre-level accuracy inside a UTM zone, no dependency.
const A_WGS84 = 6378137;
const F_WGS84 = 1 / 298.257223563;
const K0 = 0.9996, LON0 = (105 * Math.PI) / 180, FE = 500000, FN = 10000000;
const N3 = F_WGS84 / (2 - F_WGS84);
const n1 = N3, n2 = n1 * n1, n3 = n2 * n1, n4 = n3 * n1, n5 = n4 * n1, n6 = n5 * n1;
const RECT_A = (A_WGS84 / (1 + n1)) * (1 + n2 / 4 + n4 / 64 + n6 / 256);
const ALPHA = [
  n1 / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180 - (127 * n5) / 288 + (7891 * n6) / 37800,
  (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440 + (281 * n5) / 630 - (1983433 * n6) / 1935360,
  (61 * n3) / 240 - (103 * n4) / 140 + (15061 * n5) / 26880 + (167603 * n6) / 181440,
  (49561 * n4) / 161280 - (179 * n5) / 168 + (6601661 * n6) / 7257600,
  (34729 * n5) / 80640 - (3418889 * n6) / 1995840,
  (212378941 * n6) / 319334400,
];
const BETA = [
  n1 / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360 - (81 * n5) / 512 + (96199 * n6) / 604800,
  n2 / 48 + n3 / 15 - (437 * n4) / 1440 + (46 * n5) / 105 - (1118711 * n6) / 3870720,
  (17 * n3) / 480 - (37 * n4) / 840 - (209 * n5) / 4480 + (5569 * n6) / 90720,
  (4397 * n4) / 161280 - (11 * n5) / 504 - (830251 * n6) / 7257600,
  (4583 * n5) / 161280 - (108847 * n6) / 3991680,
  (20648693 * n6) / 638668800,
];
const DELTA = [
  2 * n1 - (2 * n2) / 3 - 2 * n3 + (116 * n4) / 45 + (26 * n5) / 45 - (2854 * n6) / 675,
  (7 * n2) / 3 - (8 * n3) / 5 - (227 * n4) / 45 + (2704 * n5) / 315 + (2323 * n6) / 945,
  (56 * n3) / 15 - (136 * n4) / 35 - (1262 * n5) / 105 + (73814 * n6) / 2835,
  (4279 * n4) / 630 - (332 * n5) / 35 - (399572 * n6) / 14175,
  (4174 * n5) / 315 - (144838 * n6) / 6237,
  (601676 * n6) / 22275,
];
const E2N = (2 * Math.sqrt(n1)) / (1 + n1);

/** lon/lat (degrees) -> UTM 48S [easting, northing] in metres. */
export function lonLatToUtm(lon: number, lat: number): Pt {
  const phi = (lat * Math.PI) / 180, lam = (lon * Math.PI) / 180 - LON0;
  const sp = Math.sin(phi);
  const t = Math.sinh(Math.atanh(sp) - E2N * Math.atanh(E2N * sp));
  const xi0 = Math.atan2(t, Math.cos(lam));
  const eta0 = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let xi = xi0, eta = eta0;
  for (let j = 1; j <= 6; j++) {
    xi += ALPHA[j - 1] * Math.sin(2 * j * xi0) * Math.cosh(2 * j * eta0);
    eta += ALPHA[j - 1] * Math.cos(2 * j * xi0) * Math.sinh(2 * j * eta0);
  }
  return [FE + K0 * RECT_A * eta, FN + K0 * RECT_A * xi];
}

/** UTM 48S [easting, northing] (m) -> lon/lat (degrees). */
export function utmToLonLat(x: number, y: number): Pt {
  const xi = (y - FN) / (K0 * RECT_A), eta = (x - FE) / (K0 * RECT_A);
  let xi1 = xi, eta1 = eta;
  for (let j = 1; j <= 6; j++) {
    xi1 -= BETA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta1 -= BETA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi1) / Math.cosh(eta1));
  let phi = chi;
  for (let j = 1; j <= 6; j++) phi += DELTA[j - 1] * Math.sin(2 * j * chi);
  const lam = LON0 + Math.atan2(Math.sinh(eta1), Math.cos(xi1));
  return [(lam * 180) / Math.PI, (phi * 180) / Math.PI];
}

// ---------------------------------------------------------------------------------------------------------------------
/** Grid placement (dem.json): EPSG:32748, origin = top-left corner, rows run north to south. */
export interface GridRef { originX: number; originY: number; cellM: number; width: number; height: number }
export interface Bounds { west: number; east: number; south: number; north: number }

/** lon/lat -> fractional (col, row) through UTM 48S. Cell (c, r) covers col in [c, c+1), row in [r, r+1). */
export function lonLatToGrid(p: Pt, g: GridRef): [number, number] {
  const [x, y] = lonLatToUtm(p[0], p[1]);
  return [(x - g.originX) / g.cellM, (g.originY - y) / g.cellM];
}

/** Inverse of lonLatToGrid for fractional grid coordinates. */
export function gridToLonLat(col: number, row: number, g: GridRef): Pt {
  return utmToLonLat(g.originX + col * g.cellM, g.originY - row * g.cellM);
}

/** lon/lat bounding box of the four grid corners (the rotated grid is slightly larger than its own corner box). */
export function gridLonLatBounds(g: GridRef): Bounds {
  const cs = [gridToLonLat(0, 0, g), gridToLonLat(g.width, 0, g), gridToLonLat(0, g.height, g), gridToLonLat(g.width, g.height, g)];
  return { west: Math.min(...cs.map((c) => c[0])), east: Math.max(...cs.map((c) => c[0])), south: Math.min(...cs.map((c) => c[1])), north: Math.max(...cs.map((c) => c[1])) };
}

// ---------------------------------------------------------------------------------------------------------------------
/**
 * Warp lookup for draping a UTM grid on the lon/lat globe: an output image in lon/lat space (about one pixel per grid
 * cell) where lookup[pixel] = source cell index (row * W + col) or -1 outside the grid. Built once per grid.
 */
export interface Warp { lookup: Int32Array; width: number; height: number; rect: Bounds }

export function buildWarp(g: GridRef): Warp {
  const rect = gridLonLatBounds(g);
  const midLat = ((rect.north + rect.south) / 2) * (Math.PI / 180);
  const width = Math.ceil(((rect.east - rect.west) * (Math.PI / 180) * 6378137 * Math.cos(midLat)) / g.cellM);
  const height = Math.ceil(((rect.north - rect.south) * (Math.PI / 180) * 6335439) / g.cellM); // meridional radius of curvature near 6 S
  const lookup = new Int32Array(width * height).fill(-1);
  for (let j = 0; j < height; j++) {
    const lat = rect.north - ((j + 0.5) / height) * (rect.north - rect.south);
    for (let i = 0; i < width; i++) {
      const lon = rect.west + ((i + 0.5) / width) * (rect.east - rect.west);
      const [c, r] = lonLatToGrid([lon, lat], g);
      const col = Math.floor(c), row = Math.floor(r);
      if (col >= 0 && row >= 0 && col < g.width && row < g.height) lookup[j * width + i] = row * g.width + col;
    }
  }
  return { lookup, width, height, rect };
}

/** Fill dst (RGBA, warp.width x warp.height) from src (RGBA per grid cell) through the lookup; outside = transparent. */
export function warpRgba(src: Uint8ClampedArray, lookup: Int32Array, dst: Uint8ClampedArray): void {
  const s = new Uint32Array(src.buffer, src.byteOffset, src.length >> 2);
  const d = new Uint32Array(dst.buffer, dst.byteOffset, dst.length >> 2);
  for (let k = 0; k < lookup.length; k++) { const c = lookup[k]; d[k] = c < 0 ? 0 : s[c]; }
}
