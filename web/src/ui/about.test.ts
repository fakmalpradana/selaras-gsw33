import { describe, expect, it } from 'vitest';
import { renderAbout, BANNER_TEXT, CORE_QUESTION } from './about';
import type { DatasetEntry } from '../core/loader';

const d: DatasetEntry = { id: 'dem', title: 'DEM <x>', status: 'Sintetis', owner: null, crs: 'EPSG:32748', vertical_datum: 'MSL',
  epoch: null, resolution: '10 m', source_url: 'javascript:alert(1)', licence: null };

describe('renderAbout', () => {
  it('shows banner, question, links, status badge, escapes, no unsafe href', () => {
    const h = renderAbout([d]);
    expect(h).toContain(BANNER_TEXT);
    expect(h).toContain('Cilincing–Marunda');
    expect(CORE_QUESTION).toContain('GSW 3.3');
    expect(h).toContain('href="#/metode"');
    expect(h).toContain('href="#/keterbatasan"');
    expect(h).toContain('badge-sintetis');
    expect(h).toContain('DEM &lt;x&gt;');
    expect(h).not.toContain('href="javascript');
    expect(h).toContain('tidak tercatat');
  });
  it('handles missing registry', () => {
    expect(renderAbout(undefined)).toContain('datasets.json tidak termuat');
  });
});
