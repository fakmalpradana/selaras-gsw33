// End-to-end check on the real data: worker path (runFlood + classifyBuildings) vs an independent recount.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { runFlood } from '../../core/hydro';
import { gOfT } from '../../core/projections';
import { DEFAULT_STATE } from '../../state';
import { composeWL, effectiveTd, gScenario } from '../rob/logic';
import { classifyBuildings, parseBuildingsIndex } from './logic';

const dir = new URL('../../../public/data/', import.meta.url);
const have = ['dem.bin', 'dem.json', 'vel.bin', 'sea.bin', 'tide.json', 'slr.json', 'buildings_index.bin'].every((f) => existsSync(new URL(f, dir)));
const ab = (f: string): ArrayBuffer => { const b = readFileSync(new URL(f, dir)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

describe.skipIf(!have)('exposure counts: worker path == independent recount (real data)', () => {
  it('t = 2026, 2050, 2100 (trend, ssp245 p50, MHHW, td 2026)', () => {
    const hdr = JSON.parse(readFileSync(new URL('dem.json', dir), 'utf8'));
    const tide = JSON.parse(readFileSync(new URL('tide.json', dir), 'utf8'));
    const slr = JSON.parse(readFileSync(new URL('slr.json', dir), 'utf8'));
    const grid = { width: hdr.width, height: hdr.height, dem: new Int16Array(ab('dem.bin')), vel: new Int16Array(ab('vel.bin')), sea: new Uint8Array(ab('sea.bin')) };
    const raw = ab('buildings_index.bin');
    const b = parseBuildingsIndex(raw, raw.byteLength / 10);
    const s = { ...DEFAULT_STATE, tide: 'MHHW' as const, ssp: 'ssp245' as const, subsidence: 'trend' as const, td: 2026 };
    let prevTotal = -1;
    for (const t of [2026, 2050, 2100]) {
      const wl = composeWL(tide.levels_m, slr, s, 'p50', t);
      const g = gOfT(t, effectiveTd(hdr.epoch, s.td), gScenario(s));
      const r = runFlood(grid, [], { t, wlM: wl, g }, hdr.cell_m);
      const w = classifyBuildings(b.cell, r.depth).counts; // worker code path
      let a = 0, m = 0, c = 0; // independent recount (cm, METHODS §5)
      for (let i = 0; i < b.count; i++) {
        const d = r.depth[b.cell[i]];
        if (d <= 0) continue;
        if (d < 30) a++; else if (d <= 100) m++; else c++;
      }
      expect(w).toEqual({ lt03: a, m03to1: m, gt1: c, total: a + m + c });
      expect(w.total).toBeGreaterThanOrEqual(prevTotal);
      prevTotal = w.total;
    }
    expect(prevTotal).toBeGreaterThan(0);
  });
});
