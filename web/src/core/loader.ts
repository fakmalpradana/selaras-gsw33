// Asset loader: fetches /data/ files per contracts, validates, never throws to the caller.
import { validate, type SchemaName } from './contracts';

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
  datasets?: Array<{ id: string; title: string; status: Status; [k: string]: unknown }>;
  methods?: unknown;
  /** One record per requested asset; missing ones have ok=false. */
  records: AssetRecord[];
}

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
  const jobs: Promise<void>[] = [];
  for (const n of GRID_NAMES) jobs.push(attempt(n, async () => { out.grids[n] = await loadGrid(n, f, base); }));
  jobs.push(attempt('tide', async () => { out.tide = await getJson(f, `${base}tide.json`, 'tide'); }));
  jobs.push(attempt('slr', async () => { out.slr = await getJson(f, `${base}slr.json`, 'slr'); }));
  jobs.push(attempt('structures', async () => {
    out.structures = (await getJson(f, `${base}structures.geojson`, 'structures')) as Assets['structures'];
  }));
  jobs.push(attempt('datasets', async () => {
    out.datasets = (await getJson(f, `${base}datasets.json`, 'datasets')) as Assets['datasets'];
  }));
  jobs.push(attempt('methods', async () => { out.methods = await getJson(f, `${base}methods.json`, 'methods'); }));
  await Promise.all(jobs);
  return out;
}
