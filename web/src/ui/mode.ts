// Map interaction arbitration: while drawing a GSW segment or picking a profile line, the inspector ignores clicks.
// Releasing is deferred one tick so the very click that ends a mode is not also treated as an inspection.
const active = new Set<string>();
const listeners = new Set<(name: string, on: boolean) => void>();
export const mapMode = {
  set(name: string, on: boolean): void {
    if (on) active.add(name);
    else window.setTimeout(() => active.delete(name), 60);
    listeners.forEach((f) => f(name, on));
  },
  busy: (): boolean => active.size > 0,
  /** Notified immediately when a mode starts or ends (e.g. to emphasise the AOI boundary while drawing). */
  subscribe(fn: (name: string, on: boolean) => void): () => void { listeners.add(fn); return () => listeners.delete(fn); },
};
