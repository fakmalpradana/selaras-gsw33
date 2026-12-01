// Main-thread handle of one flood worker (grid sent on init; runs carry only scalar parameters).
import type { StructureInput } from '../../core/hydro';
import type { BuildingsMessage, FloodResponse, InitMessage, RunMessage } from '../../worker/flood.worker';

export type FloodRun = Extract<FloodResponse, { type: 'result' }>;
export interface ClientGrids { dem: Int16Array; vel: Int16Array; sea: Uint8Array; width: number; height: number }

export class FloodClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, (r: FloodRun) => void>();
  private ready: Promise<void>;
  constructor(private grids: ClientGrids, private cellM: number, structures: StructureInput[] = []) {
    this.worker = new Worker(new URL('../../worker/flood.worker.ts', import.meta.url), { type: 'module' });
    this.ready = new Promise((res) => {
      this.worker.onmessage = (e: MessageEvent<FloodResponse>) => {
        const m = e.data;
        if (m.type === 'ready') res();
        else if (m.type === 'result') { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
        else console.error('flood worker:', m.message);
      };
    });
    this.postInit(structures);
  }
  private postInit(structures: StructureInput[]): void {
    // Copies: main thread keeps its own arrays for indicators.
    const g = this.grids;
    const init: InitMessage = {
      type: 'init', cellM: this.cellM, structures,
      grid: { width: g.width, height: g.height, dem: g.dem.slice(), vel: g.vel.slice(), sea: g.sea.slice() },
    };
    this.worker.postMessage(init);
  }
  /** Replace the structure set (worker takes structures only on init, so the grid is re-sent; messages stay ordered). */
  setStructures(structures: StructureInput[]): void { this.postInit(structures); }
  /** Building centroid cells for exposure counting (T11); the worker keeps them across init messages. */
  setBuildings(cell: Uint32Array): void { this.worker.postMessage({ type: 'buildings', cell: cell.slice() } satisfies BuildingsMessage); }
  async run(params: RunMessage['params'], withBuildings = false): Promise<FloodRun> {
    await this.ready;
    const id = this.nextId++;
    return new Promise<FloodRun>((res) => {
      this.pending.set(id, res);
      this.worker.postMessage({ type: 'run', id, params, withBuildings } satisfies RunMessage);
    });
  }
}
