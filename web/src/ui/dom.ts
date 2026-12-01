// Tiny DOM helpers shared by the UI modules.
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let uidN = 0;
export function uid(prefix = 'f'): string { return `${prefix}${++uidN}`; }

/** Labelled form field: <div.field><label for>text</label>{input}[note]</div>. Keeps the label text free of the Metode button. */
export function labelled(label: string, input: HTMLElement, note?: string, methods?: string): HTMLElement {
  const w = el('div', 'field');
  if (methods) w.dataset.methods = methods;
  if (!input.id) input.id = uid();
  const l = el('label', 'field-label', label);
  l.htmlFor = input.id;
  w.append(l, input);
  if (note) w.append(el('span', 'field-note', note));
  return w;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Modal behaviour for the Metode / Tentang drawers: focus in, Tab cycle, Escape closes, focus returns on close. */
export function modalFocus(overlay: HTMLElement, panel: HTMLElement, close: () => void): { open(): void; release(): void } {
  let prev: HTMLElement | null = null;
  const onKey = (e: KeyboardEvent): void => {
    if (overlay.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => !n.hidden);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener('keydown', onKey);
  return {
    open() {
      if (!panel.contains(document.activeElement)) prev = document.activeElement as HTMLElement | null;
      (panel.querySelector<HTMLElement>('.mt-close') ?? panel).focus();
    },
    release() { prev?.focus?.(); prev = null; },
  };
}
