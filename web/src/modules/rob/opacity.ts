// Opacity of the flood raster; lowered while the LOD1 buildings are on screen so they stand out.
let value = 1;
const listeners = new Set<(a: number) => void>();
export const floodOpacity = {
  get: (): number => value,
  set(a: number): void { if (a === value) return; value = a; listeners.forEach((f) => f(a)); },
  subscribe(fn: (a: number) => void): void { listeners.add(fn); },
};
