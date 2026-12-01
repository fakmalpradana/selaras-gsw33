// Asset loader: fetches /data/ files per contracts, validates, never throws to the caller.
import { validate, type SchemaName } from './contracts';
import { parseAoiBoundary, type AoiBoundary } from './geo';
import type { GeomHeader } from '../modules/buildings/geom';

export type GridArray = Int16Array | Uint8Array;

export interface GridHeader {
  name: string;
  width: number;
  height: number;
  origin_x: number;
  origin_y: number;
  cell_m: number;
  crs: string;
  dtype: 'int16' | 'uint8';
  units: string;
  nodata: number | null;
  vertical_datum: string;
  epoch: number | null;
  source: string;
  status: Status;
}
export type Status = 'Nyata' | 'Indikatif' | 'Sintetis';
export interface Grid { header: GridHeader; data: GridArray }

export type AssetKind = 'grid' | 'json';
export interface AssetRecord {
  id: string;
  ok: boolean;
  error?: string; // set when missing/invalid
}

export interface Assets {
  grids: Record<string, Grid>;
  tide?: unknown;
  slr?: unknown;
  structures?: { type: 'FeatureCollection'; features: any[] };
  datasets?: DatasetEntry[];
  methods?: unknown;
  /** Optional (T11): buildings_index.{json,bin}, buildings_attrs.bin, buildings_kel.json. */
  buildings?: BuildingsAssets;
  /** Optional (v3): footprint polygons + height source per building (same row order as `buildings`). */
  buildingsGeom?: BuildingsGeomAssets;
  /** Optional (v3): aoi_boundary.geojson, the computable area (METHODS §5, §7.5). */
  aoiBoundary?: AoiBoundary;
  /** Optional (T11): population.json; absent = no population numbers are shown. */
  population?: Array<{ kel_id: number; name: string; pop: number; year: number; source: string }>;
  /** One record per requested asset; missing ones have ok=false. */
  records: AssetRecord[];
}

/** One datasets.json entry (contracts §7). `files` (extra field) lists what exists in /data/, so optional assets are never requested blindly. */
export interface DatasetEntry {
  id: string; title: string; status: Status;
  owner: string | null; crs: string | null; vertical_datum: string | null; epoch: string | number | null;
  resolution: string | null; source_url: string | null; licence: string | null;
  files?: string[];
}

/** True when datasets.json lists `file`. Missing/failed registry = nothing optional is listed (no blind requests, no 404). */
export function isListed(datasets: DatasetEntry[] | undefined, file: string): boolean {
  return !!datasets?.some((d) => d.files?.includes(file));
}

export interface BuildingsAssets {
  index: { count: number; status: Status; source: string; attrs_sidecar?: { fields: Array<{ name: string; dtype: string; nodata?: number }> } };
  indexBuf: ArrayBuffer;
  attrsBuf: ArrayBuffer | null;
  kel: Array<{ kel_id: number; name: string; kecamatan: string; kota: string; aoi_area_frac: number }>;
}

export interface BuildingsGeomAssets { header: GeomHeader; pos: ArrayBuffer; idx: ArrayBuffer; meta: ArrayBuffer }

export const GRID_NAMES = ['dem', 'vel', 'vel_sigma', 'sea'] as const;
export const DATA_BASE = '/data/';

type Fetcher = (url: string) => Promise<Response>;

/** Build a typed array from raw little-endian bytes, per dtype. */
export function typedArrayFor(dtype: GridHeader['dtype'], buf: ArrayBuffer): GridArray {
  switch (dtype) {
    case 'int16': return new Int16Array(buf);
    case 'uint8': return new Uint8Array(buf);
    default: throw new Error(`unsupported dtype: ${String(dtype)}`);
  }
}

async function getJson(f: Fetcher, url: string, schema: SchemaName): Promise<unknown> {
  const res = await f(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // Vite dev server answers missing files with index.html; treat non-JSON as missing.
  const text = await res.text();
  let obj: unknown;
  try { obj = JSON.parse(text); } catch { throw new Error('bukan JSON (file tidak ada)'); }
  const errs = validate(schema, obj);
  if (errs.length) throw new Error(`melanggar kontrak ${schema}: ${errs.slice(0, 3).join('; ')}`);
  return obj;
}

export async function loadGrid(name: string, f: Fetcher = fetch, base = DATA_BASE): Promise<Grid> {
  const header = (await getJson(f, `${base}${name}.json`, 'grid')) as GridHeader;
  const res = await f(`${base}${name}.bin`);
  if (!res.ok) throw new Error(`HTTP ${res.status} (.bin)`);
  const buf = await res.arrayBuffer();
  const data = typedArrayFor(header.dtype, buf);
  if (data.length !== header.width * header.height) {
    throw new Error(`ukuran .bin ${data.length} != ${header.width}x${header.height}`);
  }
  return { header, data };
}

/** Load every contract asset; failures are recorded, never thrown. */
export async function loadAssets(f: Fetcher = fetch, base = DATA_BASE): Promise<Assets> {
  const out: Assets = { grids: {}, records: [] };
  const attempt = async (id: string, fn: () => Promise<void>) => {
    try {
      await fn();
      out.records.push({ id, ok: true });
    } catch (e) {
      out.records.push({ id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
  // datasets.json first: it says which optional files exist.
  await attempt('datasets', async () => {
    out.datasets = (await getJson(f, `${base}datasets.json`, 'datasets')) as Assets['datasets'];
  });
  const jobs: Promise<void>[] = [];
  for (const n of GRID_NAMES) jobs.push(attempt(n, async () => { out.grids[n] = await loadGrid(n, f, base); }));
  jobs.push(attempt('tide', async () => { out.tide = await getJson(f, `${base}tide.json`, 'tide'); }));
  jobs.push(attempt('slr', async () => { out.slr = await getJson(f, `${base}slr.json`, 'slr'); }));
  jobs.push(attempt('structures', async () => {
    if (!isListed(out.datasets, 'structures.geojson')) throw new Error('tidak terdaftar di datasets.json (opsional)');
    out.structures = (await getJson(f, `${base}structures.geojson`, 'structures')) as Assets['structures'];
  }));
  jobs.push(attempt('aoi_boundary', async () => {
    const res = await f(`${base}aoi_boundary.geojson`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let obj: unknown;
    try { obj = JSON.parse(await res.text()); } catch { throw new Error('bukan JSON (file tidak ada)'); }
    const b = parseAoiBoundary(obj);
    if (!b) throw new Error('aoi_boundary.geojson: bentuk tidak dikenal');
    out.aoiBoundary = b;
  }).then(() => { if (!out.aoiBoundary) console.info('aoi_boundary.geojson tidak ada; batas AOI tidak digambar.'); }));
  jobs.push(attempt('methods', async () => { out.methods = await getJson(f, `${base}methods.json`, 'methods'); }));
  await Promise.all(jobs);
  return out;
}

/**
 * Optional T11 assets (buildings + population). Appends one record per asset to assets.records;
 * missing files are recorded (ok=false), never thrown. population.json is expected to be absent for now.
 */
export async function loadExposureAssets(assets: Assets, f: Fetcher = fetch, base = DATA_BASE): Promise<void> {
  const rec = (id: string, ok: boolean, error?: string) => assets.records.push({ id, ok, error });
  try {
    if (!isListed(assets.datasets, 'buildings_index.json')) throw new Error('tidak terdaftar di datasets.json (opsional)');
    const index = (await getJson(f, `${base}buildings_index.json`, 'buildings_index')) as BuildingsAssets['index'];
    const res = await f(`${base}buildings_index.bin`);
    if (!res.ok) throw new Error(`HTTP ${res.status} (.bin)`);
    const indexBuf = await res.arrayBuffer();
    if (indexBuf.byteLength !== index.count * 10) throw new Error(`ukuran buildings_index.bin ${indexBuf.byteLength} != ${index.count} x 10`);
    let attrsBuf: ArrayBuffer | null = null;
    if (isListed(assets.datasets, 'buildings_attrs.bin')) {
      const ra = await f(`${base}buildings_attrs.bin`);
      if (ra.ok) attrsBuf = await ra.arrayBuffer();
    }
    const kt = await f(`${base}buildings_kel.json`);
    if (!kt.ok) throw new Error(`HTTP ${kt.status} (buildings_kel.json)`);
    const kel = JSON.parse(await kt.text()) as BuildingsAssets['kel'];
    assets.buildings = { index, indexBuf, attrsBuf, kel };
    rec('buildings', true);
  } catch (e) {
    rec('buildings', false, e instanceof Error ? e.message : String(e));
  }
  try {
    if (!assets.buildings) throw new Error('bangunan tidak termuat');
    if (!isListed(assets.datasets, 'buildings_geom.json')) throw new Error('tidak terdaftar di datasets.json (opsional)');
    const header = JSON.parse(await (await f(`${base}buildings_geom.json`)).text()) as GeomHeader;
    const bin = async (name: string): Promise<ArrayBuffer> => {
      const r = await f(`${base}${name}`);
      if (!r.ok) throw new Error(`HTTP ${r.status} (${name})`);
      return r.arrayBuffer();
    };
    const [pos, idx, meta] = await Promise.all([bin('buildings_geom.bin'), bin('buildings_geom_idx.bin'), bin('buildings_meta.bin')]);
    if (header.count !== assets.buildings.index.count) throw new Error(`jumlah bangunan geom ${header.count} != index ${assets.buildings.index.count}`);
    assets.buildingsGeom = { header, pos, idx, meta };
    rec('buildings_geom', true);
  } catch (e) {
    rec('buildings_geom', false, e instanceof Error ? e.message : String(e));
  }
  try {
    if (!isListed(assets.datasets, 'population.json')) throw new Error('tidak terdaftar di datasets.json (opsional)');
    assets.population = (await getJson(f, `${base}population.json`, 'population')) as NonNullable<Assets['population']>;
    rec('population', true);
  } catch (e) {
    rec('population', false, e instanceof Error ? e.message : String(e));
  }
}
