// Responsive shell for the Peta 3D view. Desktop (> 1000 px) keeps the two side panels. Below that the same panel
// nodes are MOVED (not cloned, so no logic is duplicated) into one "dock": a bottom sheet on phones (< 600 px) and a
// right-hand panel on small tablets / foldable inner screens (600-1000 px). All styling lives in style.css.
import type { Viewer } from 'cesium';
import type { Layout } from './layout';
import { el } from './dom';

type Mode = 'phone' | 'tablet' | 'desktop';
const SECTIONS = [['skenario', 'Skenario'], ['struktur', 'Struktur'], ['lapisan', 'Lapisan'], ['titik', 'Titik']] as const;
type SectionId = (typeof SECTIONS)[number][0];

export function initMobile(layout: Layout, viewer: Viewer): void {
  const petaView = layout.views.peta.querySelector<HTMLElement>('.petagrid');
  const ctl = petaView?.querySelector<HTMLElement>('.ctl');
  const insp = petaView?.querySelector<HTMLElement>('.insp');
  const timeline = petaView?.querySelector<HTMLElement>('.timeline');
  const header = document.querySelector<HTMLElement>('.topbar');
  const strip = document.querySelector<HTMLElement>('.protostrip');
  const links = header?.querySelector<HTMLElement>('.toplinks');
  const themeSeg = header?.querySelector<HTMLElement>('.themeseg');
  if (!petaView || !ctl || !insp || !timeline || !header || !strip || !links || !themeSeg) return;

  // Original homes, so the panels can go back to the desktop columns.
  const homes: [HTMLElement, HTMLElement][] = [
    ...[...ctl.children].map((n) => [n as HTMLElement, ctl] as [HTMLElement, HTMLElement]),
    ...[...insp.children].map((n) => [n as HTMLElement, insp] as [HTMLElement, HTMLElement]),
  ];

  // ---- dock: handle, timeline slot, segmented control, section body ----
  const dock = el('aside', 'dock'); dock.id = 'dock'; dock.setAttribute('aria-label', 'Panel kontrol'); dock.hidden = true;
  const handle = el('button', 'dock-handle'); handle.type = 'button'; handle.setAttribute('aria-controls', 'dock-body');
  handle.append(el('span', 'sr-only', 'Panel kontrol'));
  const tlSlot = el('div', 'dock-tl');
  const tabs = el('div', 'segctl dock-tabs'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'Bagian panel');
  const body = el('div', 'dock-body'); body.id = 'dock-body';
  const tabBtns = new Map<SectionId, HTMLButtonElement>();
  const secEls = new Map<SectionId, HTMLElement>();
  for (const [id, label] of SECTIONS) {
    const b = el('button', 'seg', label); b.type = 'button'; b.dataset.sec = id;
    b.addEventListener('click', () => { setSection(id); if (mode() === 'phone') setOpen(true); });
    tabBtns.set(id, b); tabs.append(b);
    const s = el('div', 'dock-sec'); s.dataset.sec = id; s.setAttribute('aria-label', label); secEls.set(id, s); body.append(s);
  }
  dock.append(handle, tlSlot, tabs, body);
  petaView.append(dock);

  let active: SectionId = 'skenario';
  let open = false;
  function setSection(id: SectionId): void {
    active = id;
    for (const [k, b] of tabBtns) b.setAttribute('aria-pressed', String(k === id));
    for (const [k, s] of secEls) s.hidden = k !== id;
  }
  function setOpen(v: boolean): void {
    open = v;
    const phone = mode() === 'phone';
    dock.toggleAttribute('data-open', v);
    handle.setAttribute('aria-expanded', String(v));
    handle.setAttribute('aria-label', v ? 'Tutup panel kontrol' : 'Buka panel kontrol');
    // Collapsed sheet: its body is off-screen, so keep it out of the tab order and the accessibility tree.
    body.inert = phone && !v;
    if (phone && !v && body.contains(document.activeElement)) handle.focus();
  }
  handle.addEventListener('click', () => setOpen(!open));
  dock.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mode() === 'phone' && open) { e.stopPropagation(); setOpen(false); handle.focus(); } });
  // Map interactions (draw a segment, cross-section) need the map: fold the sheet away.
  for (const b of [layout.gsw.drawBtn, layout.profile.btn]) b.addEventListener('click', () => { if (mode() === 'phone') setOpen(false); });

  // ---- topbar overflow menu (phone) ----
  const more = el('details', 'more');
  const sum = el('summary'); sum.setAttribute('aria-label', 'Menu lainnya'); sum.innerHTML = '<span aria-hidden="true">☰</span><span class="more-txt">Menu</span>';
  const morePanel = el('div', 'more-panel');
  more.append(sum, morePanel);
  header.append(more);
  links.addEventListener('click', () => { more.open = false; });
  document.addEventListener('click', (e) => { if (more.open && !more.contains(e.target as Node)) more.open = false; });
  more.addEventListener('keydown', (e) => { if (e.key === 'Escape') { more.open = false; sum.focus(); } });

  // ---- prototype strip: one line with ellipsis, tap to expand (phone) ----
  const stripText = strip.querySelector<HTMLElement>('span:not(.tag)');
  const toggleStrip = (): void => {
    if (mode() !== 'phone') return;
    strip.classList.toggle('open');
    strip.setAttribute('aria-expanded', String(strip.classList.contains('open')));
  };
  strip.addEventListener('click', toggleStrip);
  strip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleStrip(); } });

  // ---- legend: small toggle button (phone) ----
  const legend = layout.mapWrap.querySelector<HTMLElement>('.legendov');
  const legendBtn = el('button', 'btn small legend-toggle', 'Legenda'); legendBtn.type = 'button';
  legendBtn.setAttribute('aria-expanded', 'false');
  legendBtn.addEventListener('click', () => {
    const on = legend?.classList.toggle('open') ?? false;
    legendBtn.setAttribute('aria-expanded', String(on));
  });
  layout.mapWrap.append(legendBtn);

  // ---- placement per mode ----
  const mqPhone = window.matchMedia('(max-width: 599.98px)');
  const mqTablet = window.matchMedia('(min-width: 600px) and (max-width: 1000px)');
  function mode(): Mode { return mqPhone.matches ? 'phone' : mqTablet.matches ? 'tablet' : 'desktop'; }

  function place(): void {
    const m = mode();
    if (m === 'desktop') {
      for (const [n, home] of homes) home.append(n);
      petaView!.insertBefore(timeline!, dock);
      dock.hidden = true;
    } else {
      for (const [n] of homes) {
        const target = secEls.get((n.dataset.sec as SectionId) ?? 'titik') ?? secEls.get('titik')!;
        target.append(n);
      }
      dock.hidden = false;
      if (m === 'phone') tlSlot.append(timeline!); else petaView!.insertBefore(timeline!, dock);
    }
    // Header: links move into the overflow menu on phones, back beside the theme toggle otherwise.
    if (m === 'phone') morePanel.append(links!); else if (links!.parentElement !== header) header!.insertBefore(links!, themeSeg!);
    // Strip behaves as a disclosure button on phones only.
    if (m === 'phone') { strip!.setAttribute('role', 'button'); strip!.tabIndex = 0; strip!.setAttribute('aria-expanded', String(strip!.classList.contains('open'))); if (stripText) stripText.title = ''; }
    else { strip!.setAttribute('role', 'note'); strip!.removeAttribute('tabindex'); strip!.removeAttribute('aria-expanded'); strip!.classList.remove('open'); }
    more.open = false;
    setOpen(m === 'phone' ? open : false);
    if (m !== 'phone') dock.removeAttribute('data-open');
    mapResize();
  }

  // The Cesium canvas must follow layout changes (sheet, rotation, fold): resize whenever the map box changes size.
  function mapResize(): void {
    if (layout.mapWrap.clientWidth > 0 && layout.mapWrap.clientHeight > 0) { viewer.resize(); viewer.scene.requestRender(); }
  }
  new ResizeObserver(mapResize).observe(layout.mapWrap);

  setSection(active);
  place();
  mqPhone.addEventListener('change', place);
  mqTablet.addEventListener('change', place);
}
