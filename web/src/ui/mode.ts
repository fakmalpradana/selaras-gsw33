// Map interaction arbitration: while drawing a GSW segment or picking a profile line, the inspector ignores clicks.
// Releasing is deferred one tick so the very click that ends a mode is not also treated as an inspection.
const active = new Set<string>();
export const mapMode = {
  set(name: string, on: boolean): void {
    if (on) active.add(name);
    else window.setTimeout(() => active.delete(name), 60);
  },
  busy: (): boolean => active.size > 0,
};
