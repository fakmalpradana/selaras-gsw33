import { describe, expect, it } from 'vitest';
import { resolveLayers } from './badges';
import type { Assets, DatasetEntry } from '../core/loader';

const e = (id: string, status: DatasetEntry['status']): DatasetEntry => ({ id, title: `T ${id}`, status, owner: null, crs: null,
  vertical_datum: null, epoch: null, resolution: null, source_url: null, licence: null });

describe('resolveLayers', () => {
  it('takes status from datasets.json, one row per entry', () => {
    const a = { grids: {}, records: [{ id: 'dem', ok: true }], datasets: [e('dem', 'Sintetis'), e('vel', 'Nyata')] } as unknown as Assets;
    const l = resolveLayers(a);
    expect(l.find((x) => x.id === 'dem')?.status).toBe('Sintetis');
    expect(l.find((x) => x.id === 'vel')?.status).toBe('Nyata');
    expect(l.find((x) => x.id === 'structures')?.status).toBe('Belum ada data');
  });
  it('failed asset or missing registry gives "Belum ada data"', () => {
    const a = { grids: {}, records: [{ id: 'dem', ok: false }], datasets: [e('dem', 'Nyata')] } as unknown as Assets;
    expect(resolveLayers(a).find((x) => x.id === 'dem')?.status).toBe('Belum ada data');
    expect(resolveLayers(null).every((x) => x.status === 'Belum ada data')).toBe(true);
  });
});
