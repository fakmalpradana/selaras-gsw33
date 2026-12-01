// Latest map-layer flood run (the raster the user sees), shared with the Ringkasan / Data / inspector views.
import type { BuildingsResult } from '../exposure/logic';

export interface MapResult {
  year: number;
  wlM: number;
  /** g(t) in years used for this run (METHODS §2). */
  g: number;
  /** Depth raster (cm), same one the map layer shows. Do not mutate. */
  depth: Int16Array;
  wetAreaHa: number;
  /** compare mode only: wet area without GSW. */
  baseAreaHa: number | null;
  compare: boolean;
  buildings?: BuildingsResult;
}

let last: MapResult | null = null;
const listeners = new Set<(r: MapResult) => void>();

export const mapResults = {
  get: (): MapResult | null => last,
  set(r: MapResult): void { last = r; listeners.forEach((f) => f(r)); },
  subscribe(fn: (r: MapResult) => void): () => void { listeners.add(fn); return () => listeners.delete(fn); },
};
