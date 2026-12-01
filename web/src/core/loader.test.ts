import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { isListed, loadAssets, loadExposureAssets, loadGrid, typedArrayFor } from './loader';

const hdr = { name: 'dem', width: 2, height: 2, origin_x: 0, origin_y: 0, cell_m: 10, crs: 'EPSG:32748',
  dtype: 'int16', units: 'cm', nodata: -32768, vertical_datum: 'MSL_UHSLC161_1995-2014', epoch: 2019.5,
  source: 'x', status: 'Nyata' };

const resp = (body: string | ArrayBuffer, ok = true) =>
  ({ ok, status: ok ? 200 : 404, text: async () => String(body), arrayBuffer: async () => body }) as unknown as Response;

describe('loader', () => {
  it('typedArrayFor picks array by dtype', () => {
    expect(typedArrayFor('int16', new ArrayBuffer(4))).toBeInstanceOf(Int16Array);
    expect(typedArrayFor('uint8', new ArrayBuffer(4))).toBeInstanceOf(Uint8Array);
  });
  it('loads a grid and checks size', async () => {
    const bin = new Int16Array([1, -2, 3, 4]).buffer;
    const f = async (u: string) => (u.endsWith('.json') ? resp(JSON.stringify(hdr)) : resp(bin));
    const g = await loadGrid('dem', f);
    expect(Array.from(g.data)).toEqual([1, -2, 3, 4]);
    const bad = async (u: string) => (u.endsWith('.json') ? resp(JSON.stringify(hdr)) : resp(new ArrayBuffer(2)));
    await expect(loadGrid('dem', bad)).rejects.toThrow(/ukuran/);
  });
  it('records missing files without throwing', async () => {
    const a = await loadAssets(async () => resp('', false));
    expect(a.records.length).toBe(10);
    expect(a.records.every((r) => !r.ok)).toBe(true);
  });
  it('treats HTML fallback as missing and validates real methods.json', async () => {
    const path = new URL('../../public/data/methods.json', import.meta.url);
    const f = async (u: string) =>
      u.endsWith('methods.json') && existsSync(path) ? resp(readFileSync(path, 'utf8')) : resp('<html>');
    const a = await loadAssets(f);
    expect(a.records.find((r) => r.id === 'methods')?.ok).toBe(true);
    expect(a.records.find((r) => r.id === 'tide')?.ok).toBe(false);
  });
  it('requests optional assets only when datasets.json lists them (no blind 404s)', async () => {
    const reg = [{ id: 'dem', title: 'x', status: 'Sintetis', owner: null, crs: null, vertical_datum: null, epoch: null,
      resolution: null, source_url: null, licence: null, files: ['dem.json', 'dem.bin'] }];
    const urls: string[] = [];
    const f = async (u: string) => { urls.push(u); return u.endsWith('datasets.json') ? resp(JSON.stringify(reg)) : resp('', false); };
    const a = await loadAssets(f);
    await loadExposureAssets(a, f);
    expect(urls.some((u) => /structures|population|buildings/.test(u))).toBe(false);
    expect(a.records.find((r) => r.id === 'structures')?.ok).toBe(false);
    expect(a.records.find((r) => r.id === 'population')?.ok).toBe(false);
    expect(isListed(reg as never, 'dem.bin')).toBe(true);
    expect(isListed(undefined, 'dem.bin')).toBe(false);
  });
});
