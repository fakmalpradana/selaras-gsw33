// Web Worker wrapper around core/hydro. Static grids are sent once ('init', transferred);
// each 'run' only carries scalar params and returns the depth buffer as a transferable.
import { classifyBuildings, type BuildingsResult } from '../modules/exposure/logic';
import { runFlood, type FloodGrid, type FloodParams, type FloodStats, type StructureInput } from '../core/hydro';

export interface InitMessage {
  type: 'init';
  grid: FloodGrid;
  structures: StructureInput[];
  cellM: number;
}
/** Building centroid cells (buildings_index.bin `cell`); kept across 'init' messages. */
export interface BuildingsMessage {
  type: 'buildings';
  cell: Uint32Array;
}
export interface RunMessage {
  type: 'run';
  id: number;
  params: FloodParams;
  /** true = also classify buildings (needs a prior 'buildings' message) right after runFlood (METHODS §5). */
  withBuildings?: boolean;
}
export type FloodRequest = InitMessage | BuildingsMessage | RunMessage;
export type FloodResponse =
  | { type: 'ready' }
  | { type: 'result'; id: number; depth: Int16Array; stats: FloodStats; buildings?: BuildingsResult }
  | { type: 'error'; id?: number; message: string };

let grid: FloodGrid | null = null;
let structures: StructureInput[] = [];
let cellM = 0;
let buildingCells: Uint32Array | null = null;

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<FloodRequest>) => void) | null;
  postMessage(msg: FloodResponse, transfer?: Transferable[]): void;
};

ctx.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      grid = m.grid;
      structures = m.structures;
      cellM = m.cellM;
      ctx.postMessage({ type: 'ready' });
    } else if (m.type === 'buildings') {
      buildingCells = m.cell;
    } else if (m.type === 'run') {
      if (!grid) throw new Error('flood worker: run before init');
      const r = runFlood(grid, structures, m.params, cellM);
      const b = m.withBuildings && buildingCells ? classifyBuildings(buildingCells, r.depth) : undefined;
      const transfer: Transferable[] = [r.depth.buffer];
      if (b) transfer.push(b.wetIdx.buffer);
      ctx.postMessage({ type: 'result', id: m.id, depth: r.depth, stats: r.stats, buildings: b }, transfer);
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', id: m.type === 'run' ? m.id : undefined, message: String(err) });
  }
};
