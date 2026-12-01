import './methods.css';
import 'katex/dist/katex.min.css';
import { renderSection, renderAll, renderLimitations, type MethodsData } from './render';

let data: MethodsData | null = null;
let overlay: HTMLElement | null = null;
let returnHash = '';

export function initMethods(methods: MethodsData): void {
  data = methods;
}

function ensureOverlay(): HTMLElement {
  if (overlay && overlay.isConnected) return overlay;
  overlay = document.createElement('div');
  overlay.className = 'mt-overlay';
  overlay.hidden = true;
  overlay.innerHTML =
    '<div class="mt-backdrop"></div><aside class="mt-drawer" role="dialog" aria-modal="true" aria-label="Metode">' +
    '<header><button type="button" class="mt-close" aria-label="Tutup">Tutup ×</button></header><div class="mt-body"></div></aside>';
  overlay.querySelector('.mt-backdrop')!.addEventListener('click', closeMethods);
  overlay.querySelector('.mt-close')!.addEventListener('click', closeMethods);
  document.body.appendChild(overlay);
  return overlay;
}

function show(html: string, full: boolean): void {
  const o = ensureOverlay();
  o.classList.toggle('mt-full', full);
  o.querySelector('.mt-body')!.innerHTML = html;
  o.hidden = false;
}

export function openMethods(sectionId: string): void {
  if (!data) return;
  const sec = data.sections.find((s) => s.id === sectionId);
  if (!sec) return;
  show(renderSection(sec, data.refs), false);
}

export function closeMethods(): void {
  if (overlay) overlay.hidden = true;
  const h = location.hash;
  if (h === '#/metode' || h === '#/keterbatasan') {
    history.replaceState(null, '', returnHash || location.pathname + location.search);
    // replaceState does not fire hashchange; nothing else to do
  }
}

export function handleRoute(): void {
  const h = location.hash;
  if (!data) return;
  if (h === '#/metode') show(renderAll(data), true);
  else if (h === '#/keterbatasan') show(renderLimitations(data), true);
  else if (overlay && overlay.classList.contains('mt-full')) overlay.hidden = true;
}

export function initMethodsRoutes(): void {
  const h = location.hash;
  if (h !== '#/metode' && h !== '#/keterbatasan') returnHash = h;
  window.addEventListener('hashchange', () => {
    const cur = location.hash;
    if (cur !== '#/metode' && cur !== '#/keterbatasan') returnHash = cur;
    handleRoute();
  });
  handleRoute();
}

/** Minimal element surface needed for button insertion (testable without a DOM). */
export interface ButtonHost {
  getAttribute(name: string): string | null;
  querySelector(sel: string): unknown;
  appendChild(child: any): unknown;
  ownerDocument: { createElement(tag: string): any };
}

export function ensureMethodsButton(el: ButtonHost): boolean {
  const id = el.getAttribute('data-methods');
  if (!id || el.querySelector(':scope > .mt-btn')) return false;
  const b = el.ownerDocument.createElement('button');
  b.type = 'button';
  b.className = 'mt-btn';
  b.textContent = 'Metode'; // visually replaced by an icon in CSS; the accessible name is the aria-label below
  const title = data?.sections.find((s) => s.id === id)?.title ?? id;
  b.setAttribute('aria-label', 'Metode: ' + title);
  b.title = 'Metode: ' + title;
  b.addEventListener('click', (e: Event) => { e.stopPropagation(); openMethods(id); });
  el.appendChild(b);
  return true;
}

export function attachMethodsButtons(root: HTMLElement): void {
  const scan = (r: ParentNode) => {
    if (r instanceof Element && r.hasAttribute('data-methods')) ensureMethodsButton(r);
    r.querySelectorAll('[data-methods]').forEach((el) => ensureMethodsButton(el));
  };
  scan(root);
  new MutationObserver((muts) => {
    for (const m of muts) m.addedNodes.forEach((n) => { if (n instanceof Element) scan(n); });
  }).observe(root, { childList: true, subtree: true });
}
