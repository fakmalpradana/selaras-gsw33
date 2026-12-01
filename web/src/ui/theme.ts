// Theme: "Siang" (light), "Malam" (dark), "Otomatis" (follows prefers-color-scheme). The mode is persisted in
// localStorage; the resolved theme is written to <html data-theme> so CSS tokens (ui/style.css) switch.
// Canvas/Chart.js/Cesium code reads colours from the same CSS tokens via themeColors().

export type ThemeMode = 'siang' | 'malam' | 'auto';
export type ThemeName = 'siang' | 'malam';

export const THEME_STORAGE_KEY = 'selaras-theme';
export const THEME_LABELS: Record<ThemeMode, string> = { siang: 'Siang', malam: 'Malam', auto: 'Otomatis' };

export function parseMode(v: unknown): ThemeMode {
  return v === 'siang' || v === 'malam' || v === 'auto' ? v : 'auto';
}

export function resolveTheme(mode: ThemeMode, prefersDark: boolean): ThemeName {
  return mode === 'auto' ? (prefersDark ? 'malam' : 'siang') : mode;
}

const hasDom = typeof document !== 'undefined' && typeof window !== 'undefined';
const darkQuery = (): MediaQueryList | null => (hasDom && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null);

let mode: ThemeMode = 'auto';
let current: ThemeName = 'siang';
const listeners = new Set<(t: ThemeName) => void>();
const modeListeners = new Set<(m: ThemeMode) => void>();

function readStored(): ThemeMode {
  try { return parseMode(localStorage.getItem(THEME_STORAGE_KEY)); } catch { return 'auto'; }
}

function apply(): void {
  const next = resolveTheme(mode, darkQuery()?.matches ?? false);
  const changed = next !== current;
  current = next;
  if (hasDom) {
    const root = document.documentElement;
    root.dataset.theme = next;
    root.dataset.themeMode = mode;
    root.style.colorScheme = next === 'malam' ? 'dark' : 'light';
  }
  if (changed) listeners.forEach((fn) => fn(next));
}

/** Call once at start-up (before building the UI). */
export function initTheme(): void {
  mode = readStored();
  current = '' as ThemeName; // first apply() writes the DOM without notifying (nobody is subscribed yet)
  apply();
  darkQuery()?.addEventListener('change', () => { if (mode === 'auto') apply(); });
}

export function getThemeMode(): ThemeMode { return mode; }
export function getTheme(): ThemeName { return current; }

export function setThemeMode(m: ThemeMode): void {
  mode = m;
  try { localStorage.setItem(THEME_STORAGE_KEY, m); } catch { /* private mode: keep in memory only */ }
  apply();
  modeListeners.forEach((fn) => fn(m));
}

/** Fires only when the resolved theme (siang/malam) changes. */
export function onThemeChange(fn: (t: ThemeName) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function onModeChange(fn: (m: ThemeMode) => void): () => void {
  modeListeners.add(fn);
  return () => modeListeners.delete(fn);
}

export function cssVar(name: string): string {
  return hasDom ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '';
}

/** Colours for canvas / Chart.js / Cesium, read from the active theme's CSS tokens (ui/style.css). */
export interface ThemeColors {
  ink: string; muted: string; rule: string; surface0: string; surface1: string; surface2: string;
  accent: string; danger: string; ok: string; oker: string;
  depth: [string, string, string]; bld: [string, string, string];
}
export function themeColors(): ThemeColors {
  return {
    ink: cssVar('--ink'), muted: cssVar('--muted'), rule: cssVar('--rule'),
    surface0: cssVar('--s0'), surface1: cssVar('--s1'), surface2: cssVar('--s2'),
    accent: cssVar('--accent'), danger: cssVar('--danger'), ok: cssVar('--ok'), oker: cssVar('--oker'),
    depth: [cssVar('--d1'), cssVar('--d2'), cssVar('--d3')],
    bld: [cssVar('--bld-1'), cssVar('--bld-2'), cssVar('--bld-3')],
  };
}

export const CHART_FONT = '"Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif';

/** Theme toggle (Siang / Malam, aria-pressed = the theme in force). Until the user picks, the OS preference decides. */
export function buildThemeToggle(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'themeseg';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Tema');
  const btns = new Map<ThemeName, HTMLButtonElement>();
  for (const t of ['siang', 'malam'] as ThemeName[]) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'seg'; b.textContent = THEME_LABELS[t]; b.dataset.theme = t;
    b.addEventListener('click', () => setThemeMode(t));
    btns.set(t, b); wrap.append(b);
  }
  const sync = (): void => { for (const [t, b] of btns) b.setAttribute('aria-pressed', String(t === current)); };
  onThemeChange(sync); sync();
  return wrap;
}
