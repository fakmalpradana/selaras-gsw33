import { describe, expect, it } from 'vitest';
import { NODATA, runFlood, type FloodGrid, type StructureInput } from './hydro';

// Helper: grid from rows of dem values (cm); 'S' = sea.
function make(rows: (number | 'S')[][]): FloodGrid {
  const H = rows.length;
  const W = rows[0].length;
  const dem = new Int16Array(W * H);
  const sea = new Uint8Array(W * H);
  rows.forEach((r, y) => r.forEach((v, x) => (v === 'S' ? ((sea[y * W + x] = 1), (dem[y * W + x] = -500)) : (dem[y * W + x] = v))));
  return { width: W, height: H, dem, vel: new Int16Array(W * H), sea };
}
const dike = (cells: [number, number][], W: number, crest0M = 5): StructureInput => ({
  id: 'k',
  cells: Uint32Array.from(cells.map(([x, y]) => y * W + x)),
  params: { crest0M, settleMPerYr: 0, endYear: 2000 },
});
const base = { t: 2030, wlM: 1, g: 0 }; // WL = 100 cm

describe('hydro bathtub', () => {
  it('(a) closed basin below WL is not flooded', () => {
    const grid = make([
      ['S', 300, 300, 300, 300],
      ['S', 300, 0, 0, 300],
      ['S', 300, 0, 0, 300],
      ['S', 300, 300, 300, 300],
    ]);
    const r = runFlood(grid, [], base, 10);
    expect(r.stats.wetCells).toBe(0);
    expect(Array.from(r.depth).every((d) => d === 0)).toBe(true);
  });

  it('open low land floods with depth = WL - Z (cm) and area in ha', () => {
    const grid = make([['S', 20, 60, 150, 0]]);
    const r = runFlood(grid, [], base, 100);
    expect(Array.from(r.depth)).toEqual([0, 80, 40, 0, 0]); // x=4 low but cut off by 150
    expect(r.stats.wetCells).toBe(2);
    expect(r.stats.wetAreaHa).toBe(2); // 2 * 100m*100m = 2 ha
  });

  it('nodata is never wet and blocks flow', () => {
    const grid = make([['S', NODATA, 0]]);
    expect(runFlood(grid, [], base, 10).stats.wetCells).toBe(0);
  });

  it('(b) 1-cell gap in a dike floods the area behind; no gap protects it', () => {
    const rows: (number | 'S')[][] = [];
    for (let y = 0; y < 5; y++) rows.push(['S', 0, 0, 0, 0, 0]); // dike column x=2
    const grid = make(rows);
    const full = dike([[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]], 6);
    const gap = dike([[2, 0], [2, 1], [2, 3], [2, 4]], 6); // (2,2) missing
    const closed = runFlood(grid, [full], base, 10);
    expect(closed.depth[0 * 6 + 3]).toBe(0);
    expect(closed.depth[0 * 6 + 1]).toBe(100); // seaward side still wet
    const open = runFlood(grid, [gap], base, 10);
    expect(open.depth[0 * 6 + 5]).toBe(100); // behind the dike now wet via the gap
    expect(open.depth[4 * 6 + 3]).toBe(100);
  });

  it('structure not yet complete or overtopped does not block', () => {
    const rows: (number | 'S')[][] = [['S', 0, 0, 0]];
    const grid = make(rows);
    const s: StructureInput = { id: 'k', cells: Uint32Array.of(1), params: { crest0M: 5, settleMPerYr: 0, endYear: 2040 } };
    expect(runFlood(grid, [s], { ...base, t: 2035 }, 10).stats.wetCells).toBe(3); // before e_k
    expect(runFlood(grid, [s], { ...base, t: 2040 }, 10).stats.wetCells).toBe(0); // blocks
    expect(runFlood(grid, [s], { ...base, t: 2040, wlM: 5 }, 10).stats.wetCells).toBe(0); // C == WL still blocks (>=)
    expect(runFlood(grid, [s], { ...base, t: 2040, wlM: 5.1 }, 10).stats.wetCells).toBe(3); // overtopped
  });

  it('(c) 4 vs 8 neighbours differ at a diagonal joint', () => {
    // Wall cells (2,0),(2,1) and (3,2),(3,3),(3,4) meet diagonally between (2,1) and (3,2).
    // (3,1) is behind the wall: reachable from (2,2) only diagonally.
    const rows: (number | 'S')[][] = [];
    for (let y = 0; y < 5; y++) rows.push(['S', 0, 0, 0, 0, 0]);
    const grid = make(rows);
    const wall = dike([[2, 0], [2, 1], [3, 2], [3, 3], [3, 4]], 6);
    const r4 = runFlood(grid, [wall], { ...base, eightNeighbour: false }, 10);
    const r8 = runFlood(grid, [wall], { ...base, eightNeighbour: true }, 10);
    const idx = 1 * 6 + 3; // (3,1)
    expect(r4.depth[idx]).toBe(0);
    expect(r8.depth[idx]).toBe(100);
    expect(r8.stats.wetCells).toBeGreaterThan(r4.stats.wetCells);
  });

  it('vel and g lower the ground (mm/yr -> cm)', () => {
    const grid = make([['S', 150]]);
    grid.vel[1] = -50; // -5 cm/yr
    expect(runFlood(grid, [], { ...base, g: 5 }, 10).depth[1]).toBe(0); // 150-25 = 125 > 100
    expect(runFlood(grid, [], { ...base, g: 15 }, 10).depth[1]).toBe(25); // 150-75 = 75 -> d=25
  });
});

describe('sea cells under structures (METHODS §4)', () => {
  // Sea on left (x 0..2), wall on sea cells at x=2 (rows 0..4), land x 3..5. Left edge sea cells are seeds.
  const rows = (): (number | 'S')[][] => Array.from({ length: 5 }, () => ['S', 'S', 'S', 0, 0, 0] as (number | 'S')[]);
  const W = 6;
  const wall = (gap: boolean): StructureInput =>
    dike([[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]].filter(([, y]) => !(gap && y === 2)) as [number, number][], W, 5);
  it('closed wall on sea cells (F > 0) keeps land behind dry', () => {
    const r = runFlood(make(rows()), [wall(false)], base, 10);
    expect(r.stats.wetCells).toBe(0);
  });
  it('1-cell gap lets land flood', () => {
    const r = runFlood(make(rows()), [wall(true)], base, 10);
    expect(r.depth[2 * W + 3]).toBe(100);
    expect(r.stats.wetCells).toBe(15);
  });
  it('overtopped wall (F < 0) does not block', () => {
    const r = runFlood(make(rows()), [wall(false)], { ...base, wlM: 6 }, 10);
    expect(r.stats.wetCells).toBe(15);
  });
  it('sea cells not connected to an edge seed are not seeds', () => {
    // interior sea pocket surrounded by high land: nothing floods
    const g = make([[300, 300, 300, 300, 300], [300, 'S', 0, 300, 300], [300, 300, 300, 300, 300]]);
    expect(runFlood(g, [], base, 10).stats.wetCells).toBe(0);
  });
});

describe('benchmark', () => {
  it('1555 x 1113 synthetic grid', () => {
    const W = 1555;
    const H = 1113;
    const n = W * H;
    const dem = new Int16Array(n);
    const vel = new Int16Array(n);
    const sea = new Uint8Array(n);
    let s = 12345;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (x < 150) sea[i] = 1;
        // gentle slope 0 -> ~400 cm across the width, plus noise; most of the grid floods at WL=200 cm
        dem[i] = Math.round((x / W) * 400 + (rnd() - 0.5) * 60);
        vel[i] = -Math.round(rnd() * 80);
      }
    const cells: number[] = [];
    for (let y = 0; y < H; y++) if (y % 50 !== 0) cells.push(y * W + 400); // dike with gaps
    const st: StructureInput = { id: 'k', cells: Uint32Array.from(cells), params: { crest0M: 4, settleMPerYr: 0, endYear: 2000 } };
    const grid: FloodGrid = { width: W, height: H, dem, vel, sea };
    const times: number[] = [];
    let wet = 0;
    for (let k = 0; k < 6; k++) {
      const r = runFlood(grid, [st], { t: 2050, wlM: 2, g: 10, eightNeighbour: false }, 10);
      times.push(r.stats.ms);
      wet = r.stats.wetCells;
    }
    const best = Math.min(...times.slice(1));
    console.log(`[benchmark] ${n} cells, cold ${times[0].toFixed(1)} ms, warm best ${best.toFixed(1)} ms, wet ${wet}`);
    expect(wet).toBeGreaterThan(100000);
    expect(best).toBeLessThan(300);
  });
});

describe('vel nodata guard (METHODS §2)', () => {
  it('treats vel NODATA as v = 0, not as -327.68 m/yr', async () => {
    const { runFlood, NODATA: ND } = await import('./hydro');
    // 1x3 strip: sea | land 0 cm | land 100 cm with vel nodata; WL 0.5 m, g = 10 yr.
    // Without the guard the last cell would sink 32768 cm and flood.
    const grid = { width: 3, height: 1, dem: new Int16Array([-300, 0, 100]), vel: new Int16Array([0, 0, ND]),
      sea: new Uint8Array([1, 0, 0]) };
    const r = runFlood(grid as any, [], { t: 2036, wlM: 0.5, g: 10, eightNeighbour: false } as any, 10);
    expect(r.stats.wetCells).toBe(1);
  });
});
