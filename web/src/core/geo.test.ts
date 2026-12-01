import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { buildWarp, gridToLonLat, lonLatToGrid, lonLatToUtm, parseAoiBoundary, pointInParts, pointInPolygon, pointInRing, utmToLonLat, warpRgba, type GridRef, type Ring } from './geo';
import { parseBuildingsIndex } from '../modules/exposure/logic';
import { footprintCentroid, parseGeom } from '../modules/buildings/geom';

const sq: Ring = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
const hole: Ring = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
const L: Ring = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10], [0, 0]];

describe('pointInPolygon', () => {
  it('inside / outside a square', () => {
    expect(pointInRing([5, 5], sq)).toBe(true);
    expect(pointInRing([11, 5], sq)).toBe(false);
    expect(pointInRing([-1, 5], sq)).toBe(false);
    expect(pointInRing([5, 11], sq)).toBe(false);
  });
  it('concave polygon: notch is outside', () => {
    expect(pointInRing([2, 8], L)).toBe(true);
    expect(pointInRing([8, 8], L)).toBe(false);
    expect(pointInRing([8, 2], L)).toBe(true);
  });
  it('holes are outside', () => {
    expect(pointInPolygon([5, 5], [sq, hole])).toBe(false);
    expect(pointInPolygon([2, 2], [sq, hole])).toBe(true);
    expect(pointInPolygon([2, 2], [])).toBe(false);
  });
});

describe('parseAoiBoundary', () => {
  it('reads the pipeline shape and rejects garbage', () => {
    const fc = { features: [{ properties: { name: 'X', status: 'Indikatif', rule: 'r' }, geometry: { type: 'Polygon', coordinates: [sq] } }] };
    const b = parseAoiBoundary(fc);
    expect(b?.status).toBe('Indikatif');
    expect(b?.rings).toHaveLength(1);
    expect(parseAoiBoundary({ features: [] })).toBeNull();
    expect(parseAoiBoundary(null)).toBeNull();
  });
});


describe('MultiPolygon', () => {
  it('parses and tests any part, outside every hole', () => {
    const far: Ring = [[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]];
    const fc = { features: [{ properties: {}, geometry: { type: 'MultiPolygon', coordinates: [[sq, hole], [far]] } }] };
    const b = parseAoiBoundary(fc)!;
    expect(b.parts).toHaveLength(2);
    expect(b.rings).toHaveLength(3);
    expect(pointInParts([2, 2], b.parts)).toBe(true);
    expect(pointInParts([25, 25], b.parts)).toBe(true);
    expect(pointInParts([5, 5], b.parts)).toBe(false); // in the hole of part 1
    expect(pointInParts([15, 15], b.parts)).toBe(false);
  });
});

// Independent reference: pyproj 3 (PROJ), EPSG:4326 -> EPSG:32748, always_xy, computed outside this repo:
//   (106.9, -6.1)   -> (710271.2152922618, 9325370.61012767)
//   (106.97, -6.16) -> (717996.6252600373, 9318706.3662461)
//   (105.0, -6.0)   -> (500000.0, 9336795.432607338)  (central meridian: easting = FE)
//   EPSG:32748 (709130, 9328700) -> (106.88958668002927, -6.069934125096487)   [grid origin of dem.json]
describe('UTM 48S transverse Mercator', () => {
  it('matches PROJ at known checkpoints (< 1 mm, < 1e-9 deg)', () => {
    const cases: [[number, number], [number, number]][] = [
      [[106.9, -6.1], [710271.2152922618, 9325370.61012767]],
      [[106.97, -6.16], [717996.6252600373, 9318706.3662461]],
      [[105.0, -6.0], [499999.9999999972, 9336795.432607338]],
    ];
    for (const [ll, xy] of cases) {
      const [x, y] = lonLatToUtm(ll[0], ll[1]);
      expect(Math.abs(x - xy[0])).toBeLessThan(0.001);
      expect(Math.abs(y - xy[1])).toBeLessThan(0.001);
    }
    const [lon, lat] = utmToLonLat(709130, 9328700);
    expect(Math.abs(lon - 106.88958668002927)).toBeLessThan(1e-9);
    expect(Math.abs(lat - -6.069934125096487)).toBeLessThan(1e-9);
  });
  it('round-trips 3 UTM points within 1 mm', () => {
    for (const [x, y] of [[709130, 9328700], [718000, 9319000], [713500, 9323456.789]]) {
      const [lon, lat] = utmToLonLat(x, y);
      const [x2, y2] = lonLatToUtm(lon, lat);
      expect(Math.abs(x2 - x)).toBeLessThan(0.001);
      expect(Math.abs(y2 - y)).toBeLessThan(0.001);
    }
  });
});

describe('grid mapping and warp', () => {
  const g: GridRef = { originX: 709130, originY: 9328700, cellM: 10, width: 40, height: 30 };
  it('cell <-> lon/lat round trip', () => {
    const [c, r] = lonLatToGrid(gridToLonLat(12.25, 7.75, g), g);
    expect(c).toBeCloseTo(12.25, 6);
    expect(r).toBeCloseTo(7.75, 6);
  });
  it('warp lookup: lookup agrees with the mapping at pixel centres; rgba copy', () => {
    const w = buildWarp(g);
    expect(w.lookup.length).toBe(w.width * w.height);
    const src = new Uint8ClampedArray(g.width * g.height * 4);
    for (let i = 0; i < g.width * g.height; i++) src[i * 4] = i % 251;
    const dst = new Uint8ClampedArray(w.width * w.height * 4);
    warpRgba(src, w.lookup, dst);
    for (let k = 0; k < w.lookup.length; k += 37) expect(dst[k * 4]).toBe(w.lookup[k] < 0 ? 0 : w.lookup[k] % 251);
    // a pixel inside the box maps back to the cell that contains its own lon/lat
    const k = w.lookup.findIndex((v) => v >= 0);
    const i = k % w.width, j = (k - i) / w.width;
    const lon = w.rect.west + ((i + 0.5) / w.width) * (w.rect.east - w.rect.west);
    const lat = w.rect.north - ((j + 0.5) / w.height) * (w.rect.north - w.rect.south);
    const [c, r] = lonLatToGrid([lon, lat], g);
    expect(w.lookup[k]).toBe(Math.floor(r) * g.width + Math.floor(c));
  });
});

// Real data: the draped (warped) raster cell under a building centroid must be the cell the pipeline assigned to it.
const dir = new URL('../../public/data/', import.meta.url);
const have = ['dem.json', 'buildings_index.json', 'buildings_index.bin', 'buildings_geom.json', 'buildings_geom.bin', 'buildings_geom_idx.bin', 'buildings_meta.bin'].every((f) => existsSync(new URL(f, dir)));
describe.skipIf(!have)('warped raster vs building cells (real data)', () => {
  it('>= 99% of 1000 random building centroids map to their own cell; warped image agrees within one cell; offset stats', () => {
    const rd = (f: string): Buffer => readFileSync(new URL(f, dir));
    const ab = (f: string): ArrayBuffer => { const b = rd(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
    const h = JSON.parse(rd('dem.json').toString());
    const g: GridRef = { originX: h.origin_x, originY: h.origin_y, cellM: h.cell_m, width: h.width, height: h.height };
    const idx = JSON.parse(rd('buildings_index.json').toString());
    const b = parseBuildingsIndex(ab('buildings_index.bin'), idx.count);
    const geom = parseGeom(JSON.parse(rd('buildings_geom.json').toString()), ab('buildings_geom.bin'), ab('buildings_geom_idx.bin'), ab('buildings_meta.bin'));
    const w = buildWarp(g);
    let seed = 7;
    const rnd = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
    let ok = 0, near = 0, mapped = 0, n = 0;
    const off: number[] = [];
    while (n < 1000) {
      const i = Math.floor(rnd() * geom.count);
      if (b.cell[i] >= g.width * g.height) continue;
      n++;
      const [lon, lat] = footprintCentroid(geom, i);
      const px = Math.floor(((lon - w.rect.west) / (w.rect.east - w.rect.west)) * w.width);
      const py = Math.floor(((w.rect.north - lat) / (w.rect.north - w.rect.south)) * w.height);
      const lc = w.lookup[py * w.width + px];
      if (lc === b.cell[i]) ok++;
      // nearest-pixel sampling of a 10 m raster: the pixel centre can be a few metres off the centroid, so it may land in a neighbour cell
      if (lc >= 0 && Math.abs((lc % g.width) - (b.cell[i] % g.width)) <= 1 && Math.abs(Math.floor(lc / g.width) - Math.floor(b.cell[i] / g.width)) <= 1) near++;
      // exact mapping used by every module (inspector, GSW, profile, buildings): centroid -> cell
      const [fc, fr] = lonLatToGrid([lon, lat], g);
      if (Math.floor(fr) * g.width + Math.floor(fc) === b.cell[i]) mapped++;
      // offset between the true centroid and the centre of the cell that colours it (UTM metres)
      const [cx, cy] = lonLatToUtm(lon, lat);
      const col = b.cell[i] % g.width, row = (b.cell[i] - col) / g.width;
      off.push(Math.hypot(cx - (g.originX + (col + 0.5) * g.cellM), cy - (g.originY - (row + 0.5) * g.cellM)));
    }
    off.sort((a, c) => a - c);
    console.info(`warp check: mapping ${mapped}/${n} = building cell; warped pixel exact ${ok}/${n}, within 1 cell ${near}/${n}; centroid-to-cell-centre offset median ${off[500].toFixed(1)} m, p95 ${off[950].toFixed(1)} m, max ${off[off.length - 1].toFixed(1)} m`);
    expect(mapped / n).toBeGreaterThanOrEqual(0.99);
    expect(near / n).toBeGreaterThanOrEqual(0.99);
    expect(ok / n).toBeGreaterThan(0.4); // exact pixel match is limited by nearest-pixel quantisation (old affine mapping: ~2%)
    expect(off[950]).toBeLessThan(10); // within the 10 m cell (half-diagonal 7.07 m, + footprint/centroid differences)
  });
});
