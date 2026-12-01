// Hash router for the three views. Overlay routes (#/metode, #/keterbatasan, #/tentang) are owned by their modules and
// never change the view underneath.
export type ViewId = 'ringkasan' | 'peta' | 'data';
export const VIEWS: { id: ViewId; label: string }[] = [
  { id: 'ringkasan', label: 'Ringkasan' },
  { id: 'peta', label: 'Peta 3D' },
  { id: 'data', label: 'Data' },
];
export const DEFAULT_VIEW: ViewId = 'ringkasan';
const OVERLAYS = new Set(['#/metode', '#/keterbatasan', '#/tentang']);

export const hashOf = (v: ViewId): string => `#/${v}`;
export const isOverlayHash = (h: string): boolean => OVERLAYS.has(h);

/** View to show for a hash: a view hash selects it, an overlay hash keeps `current`, anything else falls back to the default. */
export function resolveView(hash: string, current: ViewId | null): ViewId {
  if (isOverlayHash(hash)) return current ?? DEFAULT_VIEW;
  const v = VIEWS.find((x) => hashOf(x.id) === hash);
  return v ? v.id : DEFAULT_VIEW;
}

/** Wire hashchange; calls `apply` whenever the view changes (and once at start). Unknown hashes are rewritten to the default. */
export function initRouter(apply: (v: ViewId) => void): void {
  let current: ViewId | null = null;
  const sync = (): void => {
    const h = location.hash;
    const v = resolveView(h, current);
    if (!isOverlayHash(h) && h !== hashOf(v)) history.replaceState(null, '', hashOf(v));
    if (v !== current) { current = v; apply(v); }
  };
  window.addEventListener('hashchange', sync);
  sync();
}
