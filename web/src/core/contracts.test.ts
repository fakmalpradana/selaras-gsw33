import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validate } from './contracts';

describe('contracts', () => {
  it('methods.json from pipeline is valid', () => {
    const m = JSON.parse(readFileSync(new URL('../../public/data/methods.json', import.meta.url), 'utf8'));
    expect(validate('methods', m)).toEqual([]);
  });
  it('grid header rejects wrong CRS', () => {
    const h = { name: 'dem', width: 2, height: 2, origin_x: 0, origin_y: 0, cell_m: 10, crs: 'EPSG:4326',
      dtype: 'int16', units: 'cm', nodata: -32768, vertical_datum: 'MSL_UHSLC161_1995-2014', epoch: 2019.5,
      source: 'x', status: 'Nyata' };
    expect(validate('grid', h).length).toBeGreaterThan(0);
    expect(validate('grid', { ...h, crs: 'EPSG:32748' })).toEqual([]);
  });
});
