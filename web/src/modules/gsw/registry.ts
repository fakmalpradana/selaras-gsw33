// Geometry registry for structure segments (parameters live in state.structures).
import type { Segment } from './logic';

type Listener = () => void;
const segments = new Map<string, Segment>();
const listeners = new Set<Listener>();
const emit = (): void => listeners.forEach((f) => f());

export const registry = {
  all: (): Segment[] => [...segments.values()],
  get: (id: string): Segment | undefined => segments.get(id),
  set(seg: Segment): void { segments.set(seg.id, seg); emit(); },
  setMany(list: Segment[]): void { for (const s of list) segments.set(s.id, s); emit(); },
  remove(id: string): void { if (segments.delete(id)) emit(); },
  clear(): void { segments.clear(); emit(); },
  subscribe(fn: Listener): () => void { listeners.add(fn); return () => listeners.delete(fn); },
};
