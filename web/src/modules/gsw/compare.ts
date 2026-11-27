// Draggable divider for compare mode (Cesium imagery split: left = tanpa GSW, right = dengan GSW).
import type { Viewer } from 'cesium';

export interface SplitDivider { show(on: boolean): void }

export function createSplitDivider(viewer: Viewer, host: HTMLElement): SplitDivider {
  const bar = document.createElement('div');
  bar.className = 'split-divider';
  bar.hidden = true;
  const handle = document.createElement('div');
  handle.className = 'split-handle';
  handle.textContent = '⇹';
  const l = document.createElement('span'); l.className = 'split-label left'; l.textContent = 'Tanpa GSW';
  const r = document.createElement('span'); r.className = 'split-label right'; r.textContent = 'Dengan GSW';
  bar.append(l, handle, r);
  host.append(bar);

  const setPos = (frac: number): void => {
    const f = Math.min(0.98, Math.max(0.02, frac));
    viewer.scene.splitPosition = f;
    bar.style.left = `${f * 100}%`;
  };
  setPos(0.5);

  let dragging = false;
  bar.addEventListener('pointerdown', (e) => { dragging = true; bar.setPointerCapture(e.pointerId); e.preventDefault(); });
  bar.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = host.getBoundingClientRect();
    setPos((e.clientX - rect.left) / rect.width);
  });
  const end = (e: PointerEvent): void => { dragging = false; if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId); };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);

  return { show(on) { bar.hidden = !on; } };
}
