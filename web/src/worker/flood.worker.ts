// Web Worker wrapper around core/hydro. Static grids are sent once ('init', transferred);
// each 'run' only carries scalar params and returns the depth buffer as a transferable.
import { runFlood, type FloodGrid, type FloodParams, type FloodStats, type StructureInput } from '../core/hydro';

export interface InitMessage {
  type: 'init';
  grid: FloodGrid;
  structures: StructureInput[];
  cellM: number;
}
export interface RunMessage {
  type: 'run';
  id: number;
  params: FloodParams;
}
export type FloodRequest = InitMessage | RunMessage;
export type FloodResponse =
  | { type: 'ready' }
  | { type: 'result'; id: number; depth: Int16Array; stats: FloodStats }
  | { type: 'error'; id?: number; message: string };

let grid: FloodGrid | null = null;
let structures: StructureInput[] = [];
let cellM = 0;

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
    } else if (m.type === 'run') {
      if (!grid) throw new Error('flood worker: run before init');
      const r = runFlood(grid, structures, m.params, cellM);
      ctx.postMessage({ type: 'result', id: m.id, depth: r.depth, stats: r.stats }, [r.depth.buffer]);
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', id: m.type === 'run' ? m.id : undefined, message: String(err) });
  }
};
