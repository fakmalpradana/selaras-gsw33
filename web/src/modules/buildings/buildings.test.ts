import { describe, expect, it } from 'vitest';
import { buildingsCsv, buildingsGeoJSON, CSV_HEAD, FOOTPRINT_ATTRIBUTION, type ScenarioMeta } from './export';
import { buildingId, footprintCentroid, footprintFlat, footprintRing, heightM, parseGeom, type GeomHeader } from './geom';

// Two buildings: a unit square (0.001 deg) at the origin and a triangle; 2 tiles.
function fixture() {
  const verts = new Float32Array([0, 0, 0.001, 0, 0.001, 0.001, 0, 0.001, 0.002, 0.002, 0.003, 0.002, 0.002, 0.003]);
  const idx = new Uint32Array([0, 4, 7]);
  const meta = new ArrayBuffer(8);
  const dv = new DataView(meta);
  dv.setUint8(0, 0); dv.setUint8(1, 0); dv.setUint16(2, 1, true);
  dv.setUint8(4, 3); dv.setUint8(5, 0); dv.setUint16(6, 1, true);
  const h: GeomHeader = { count: 2, lon0: 106.9, lat0: -6.1, vertex_count: 7, tiles: ['AG-26-D', 'AH-27-C'], status_footprint: 'Nyata', status_height: 'Indikatif' };
  return { h, g: parseGeom(h, verts.buffer, idx.buffer, meta) };
}

const META: ScenarioMeta = {
  year: 2100, ssp: 'SSP2-4.5', percentile: 'p50', tideLevel: 'MHHW', tideM: 0.43, eta: 0, subsidence: 'tren berlanjut',
  activeStructures: [], generatedAt: '2026-12-01T00:00:00.000Z', statusFootprint: 'Nyata', statusHeight: 'Indikatif', statusFlood: 'Sintetis', licence: 'belum dikonfirmasi',
};

describe('parseGeom', () => {
  it('decodes rings, meta and ids', () => {
    const { g } = fixture();
    expect(g.header.status_footprint).toBe('Nyata');
    expect(g.count).toBe(2);
    expect(Array.from(g.heightSrc)).toEqual([0, 3]);
    expect(buildingId(g, 0)).toBe('AH-27-C-1');
    expect(buildingId(g, 1)).toBe('AH-27-C-2');
    const f = footprintFlat(g, 0);
    expect(f).toHaveLength(8);
    expect(f[0]).toBeCloseTo(106.9, 6);
    expect(f[2]).toBeCloseTo(106.901, 5);
    expect(f[5]).toBeCloseTo(-6.099, 5);
    const ring = footprintRing(g, 1);
    expect(ring).toHaveLength(4);
    expect(ring[0]).toEqual(ring[3]);
  });
  it('centroid of the square is its centre', () => {
    const { g } = fixture();
    const [lon, lat] = footprintCentroid(g, 0);
    expect(lon).toBeCloseTo(106.9005, 5);
    expect(lat).toBeCloseTo(-6.0995, 5);
  });
  it('rejects mismatched sizes', () => {
    const { h } = fixture();
    expect(() => parseGeom(h, new ArrayBuffer(8), new ArrayBuffer(12), new ArrayBuffer(8))).toThrow(/buildings_geom\.bin/);
    expect(() => parseGeom(h, new ArrayBuffer(56), new ArrayBuffer(8), new ArrayBuffer(8))).toThrow(/idx/);
    expect(() => parseGeom(h, new ArrayBuffer(56), new ArrayBuffer(12), new ArrayBuffer(4))).toThrow(/meta/);
  });
  it('height helper: -1 is unknown, never a default', () => {
    expect(heightM(-1)).toBeNull();
    expect(heightM(0)).toBeNull();
    expect(heightM(125)).toBe(12.5);
  });
});

describe('export shape', () => {
  const rows = (g: ReturnType<typeof fixture>['g']) => [
    { i: 0, kelurahan: 'Marunda', heightDm: 85, z0Cm: 30, depthCm: 120, cls: 2 as const },
    { i: 1, kelurahan: 'Cilincing, Utara', heightDm: -1, z0Cm: -32768, depthCm: 10, cls: 0 as const },
  ].map((r) => ({ ...r, kelurahan: g ? r.kelurahan : '' }));

  it('CSV: comment header with scenario + attribution, then header row and one row per building', () => {
    const { g } = fixture();
    const lines = buildingsCsv(g, rows(g), META).split('\r\n');
    const comments = lines.filter((l) => l.startsWith('# '));
    for (const key of ['tahun: 2100', 'SSP: SSP2-4.5', 'persentil: p50', 'level_pasut: MHHW (0.43 m MSL)', 'eta_m: 0', 'skenario_penurunan_tanah', 'struktur_aktif: tidak ada', 'dibuat: 2026', 'status_tapak: Nyata', 'status_tinggi: Indikatif', 'lisensi: belum dikonfirmasi', FOOTPRINT_ATTRIBUTION]) {
      expect(comments.some((c) => c.includes(key))).toBe(true);
    }
    expect(lines[comments.length]).toBe(CSV_HEAD.join(','));
    const body = lines.slice(comments.length + 1);
    expect(body).toHaveLength(2);
    expect(body[0]).toBe('AH-27-C-1,1,Marunda,8.5,BHM,0.3,1.2,lebih dari 1 m');
    expect(body[1]).toBe('AH-27-C-2,2,"Cilincing, Utara",,tidak tercatat,,0.1,"kurang dari 0,3 m"');
  });

  it('GeoJSON: top-level properties + closed polygons + per-feature attributes; unknown stays null', () => {
    const { g } = fixture();
    const gj = JSON.parse(buildingsGeoJSON(g, rows(g), META));
    expect(gj.type).toBe('FeatureCollection');
    expect(gj.properties.tahun).toBe('2100');
    expect(gj.properties.sumber).toBe(FOOTPRINT_ATTRIBUTION);
    expect(gj.properties.status_tinggi).toBe('Indikatif');
    expect(gj.properties.lisensi).toBe('belum dikonfirmasi');
    expect(gj.features).toHaveLength(2);
    const f0 = gj.features[0];
    expect(f0.geometry.type).toBe('Polygon');
    expect(f0.geometry.coordinates[0]).toHaveLength(5);
    expect(f0.geometry.coordinates[0][0]).toEqual(f0.geometry.coordinates[0][4]);
    expect(f0.properties).toMatchObject({ id: 'AH-27-C-1', height_m: 8.5, height_source: 'BHM', z0_m: 0.3, depth_m: 1.2 });
    expect(gj.features[1].properties).toMatchObject({ height_m: null, z0_m: null, height_source: 'tidak tercatat' });
  });
});
