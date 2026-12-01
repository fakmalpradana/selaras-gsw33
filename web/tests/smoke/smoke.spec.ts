// Smoke test: the three views in both themes, scenario/GSW flows, keyboard; fails on ANY console/page error and on any
// HTTP >= 400 from our own origin (optional assets are skipped via datasets.json, so zero 404s expected).
// Screenshots: docs/screenshots/v2_{ringkasan,peta,data}_{siang,malam}.png (1366x768) and v2_mobile_ringkasan.png (390 wide).
// The GSW below is a TEST segment: TEST_* values exist only in this script to exercise the UI. They are NOT design
// parameters and are not app defaults.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = '../docs/screenshots';
const TEST_LINE = [[106.93, -6.105], [106.95, -6.10], [106.965, -6.105]]; // TEST ONLY
const TEST_CREST0_M = '3'; // TEST ONLY
const TEST_START_YEAR = '2027'; // TEST ONLY
const TEST_END_YEAR = '2030'; // TEST ONLY
const YEARS = [2026, 2050, 2100];

async function setYear(p: Page, y: number): Promise<void> {
  await p.locator('.timeline input[type=range]').fill(String(y));
  await p.waitForFunction((yy) => (window as any).__robLast?.year === yy, y, { timeout: 60000 });
  await p.waitForTimeout(1500);
}
const goto = async (p: Page, v: 'ringkasan' | 'peta' | 'data'): Promise<void> => {
  await p.evaluate((h) => { location.hash = h; }, `#/${v}`);
  await expect(p.locator(`nav.tabs a[href="#/${v}"]`)).toHaveAttribute('aria-current', 'page');
  await p.waitForTimeout(400);
};
const theme = async (p: Page, t: 'siang' | 'malam'): Promise<void> => {
  await p.locator(`.themeseg button[data-theme="${t}"]`).click();
  await expect(p.locator('html')).toHaveAttribute('data-theme', t);
  await p.waitForTimeout(1200);
};
/** The Ringkasan / Data views scroll inside the shell: grow the viewport to the content height for a full-length shot. */
async function fullShot(p: Page, path: string, view: string): Promise<void> {
  const h = await p.locator(`#view-${view}`).evaluate((e) => e.scrollHeight);
  await p.setViewportSize({ width: 1366, height: Math.min(4000, h + 92) });
  await p.waitForTimeout(300);
  await p.screenshot({ path });
  await p.setViewportSize({ width: 1366, height: 768 });
  await p.waitForTimeout(300);
}

test('smoke: three views x two themes, scenarios, GSW, keyboard; no console errors, no 404', async ({ page: p }) => {
  mkdirSync(OUT, { recursive: true });
  const problems: string[] = [];
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  p.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  p.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith('http://localhost:5199')) problems.push(`HTTP ${r.status()} ${r.url()}`); });

  await p.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await p.goto('/');
  await p.waitForFunction(() => (window as any).viewer && (window as any).__gsw && (window as any).__analysis?.get().ref[2100], null, { timeout: 120000 });
  // default route + top bar + prototype strip
  await expect(p.locator('nav.tabs a[aria-current="page"]')).toHaveText('Ringkasan');
  expect(await p.evaluate(() => location.hash)).toBe('#/ringkasan');
  await expect(p.locator('.protostrip')).toContainText('DEM Sintetis, bukan untuk keputusan');
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'siang');
  // Ringkasan is live: headline from the engine, answer card empty without segments, table filled
  await expect(p.locator('.hero h1')).toContainText(/Tanpa GSW, genangan rob meluas dari [\d.]+ ha pada 2026 menjadi [\d.]+ ha pada 2100\./);
  await expect(p.locator('.answer-v')).toHaveText('[tahun]');
  await expect(p.locator('.yt tbody tr').nth(1).locator('td').first()).not.toHaveText('…');
  expect(await p.locator('.yt .badge').count()).toBeGreaterThanOrEqual(3);
  await expect(p.locator('.kelrow').first()).toBeVisible();
  await expect(p.locator('.mt-btn').first()).toHaveAttribute('aria-label', /^Metode: /);

  // every indicator / figure / table carries a Metode button (class .mt-btn inside a [data-methods] element)
  const mt = (sel: string): Promise<number> => p.locator(`${sel} .mt-btn`).count();
  expect(await mt('#view-ringkasan .hero-text')).toBe(1);
  expect(await mt('#view-ringkasan .yt')).toBeGreaterThanOrEqual(5);
  expect(await mt('#view-ringkasan .fig')).toBeGreaterThanOrEqual(2);
  expect(await mt('#view-ringkasan .grid2.even')).toBeGreaterThanOrEqual(2);
  expect(await mt('.gauge')).toBe(2);
  expect(await mt('.timeline')).toBe(1);
  expect(await mt('.lyr')).toBe(5);
  expect(await mt('.insp .grp:has(.readout)')).toBeGreaterThanOrEqual(1);
  for (const [tabName, n] of [['Kelurahan', 1], ['Ruas struktur', 1], ['Bangunan', 1], ['Dataset', 1]] as const) {
    await p.evaluate(() => { location.hash = '#/data'; });
    await p.getByRole('tab', { name: new RegExp(tabName) }).click();
    expect(await mt('#dpanel')).toBeGreaterThanOrEqual(n);
  }
  await p.evaluate(() => { location.hash = '#/ringkasan'; });

  for (const t of ['siang', 'malam'] as const) {
    await theme(p, t);
    await goto(p, 'ringkasan');
    await p.screenshot({ path: `${OUT}/v2_ringkasan_${t}.png` });
    await fullShot(p, `${OUT}/v2_ringkasan_${t}_full.png`, 'ringkasan');
    await goto(p, 'peta');
    await p.waitForFunction(() => (window as any).__robLast?.year === 2050, null, { timeout: 60000 });
    await p.waitForTimeout(2500);
    await p.screenshot({ path: `${OUT}/v2_peta_${t}.png` });
    await goto(p, 'data');
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${OUT}/v2_data_${t}.png` });
  }
  await theme(p, 'siang');

  // Peta: layers each carry a status badge; inspector click; keyboard
  await goto(p, 'peta');
  expect(await p.locator('.lyr .badge').count()).toBeGreaterThanOrEqual(3);
  expect(await p.locator('ul.layers li .badge').count()).toBe(await p.locator('ul.layers li').count());
  await p.evaluate(() => (window as any).__inspect([106.95, -6.11]));
  await expect(p.locator('.readout')).toContainText('Z_g(2050)');
  await p.locator('.timeline input[type=range]').focus();
  await p.keyboard.press('PageUp');
  await p.waitForFunction(() => (window as any).__robLast?.year === 2060, null, { timeout: 60000 });
  await p.locator('.mapwrap').click({ position: { x: 300, y: 300 } });
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => (window as any).__robLast?.year === 2059, null, { timeout: 60000 });
  await p.locator('button.yr', { hasText: '2100' }).click();
  await p.waitForFunction(() => (window as any).__robLast?.year === 2100, null, { timeout: 60000 });
  await expect(p.locator('button.yr[aria-pressed="true"]')).toHaveText('2100');
  await expect(p.locator('.gauge')).toContainText('2100');

  // timeline years x no GSW
  for (const y of YEARS) await setYear(p, y);

  // demo presets
  await p.locator('button[data-preset="demo3"]').click();
  await p.waitForFunction(() => (window as any).__robLast?.year === 2100);
  expect(await p.locator('select[data-ctl="ssp"]').inputValue()).toBe('ssp585');
  await expect(p.locator('[data-ctl="percentile"] button[aria-pressed="true"]')).toHaveText('p83');
  await p.locator('button[data-preset="demo1"]').click();
  await p.waitForFunction(() => (window as any).__robLast?.year === 2026);
  expect(await p.locator('select[data-ctl="tide"]').inputValue()).toBe('HAT');
  await p.locator('button[data-preset="demo2"]').click();
  await p.waitForFunction(() => (window as any).__robLast?.year === 2050);

  // Tentang overlay keeps the view underneath
  await p.evaluate(() => { location.hash = '#/tentang'; });
  await expect(p.locator('.ab-banner')).toBeVisible();
  await expect(p.locator('.mt-body a[href="#/metode"]')).toBeVisible();
  await expect(p.locator('nav.tabs a[aria-current="page"]')).toHaveText('Peta 3D');
  await p.locator('.mt-overlay:not([hidden]) .mt-close').click();

  // Data view
  await goto(p, 'data');
  await p.getByRole('tab', { name: /Kelurahan/ }).click();
  expect(await p.locator('.tbl tbody tr').count()).toBeGreaterThanOrEqual(20);
  await expect(p.locator('th[aria-sort="descending"]')).toContainText('Tergenang 2100');
  await p.locator('.tbl thead th button', { hasText: 'Kelurahan' }).click();
  await expect(p.locator('th[aria-sort="ascending"]')).toContainText('Kelurahan');
  await p.locator('input[type=search]').fill('marunda');
  expect(await p.locator('.tbl tbody tr').count()).toBe(1);
  await p.locator('input[type=search]').fill('');
  await p.getByRole('tab', { name: /Bangunan/ }).click();
  await expect(p.locator('.vrow').first()).toBeVisible();
  expect(await p.locator('.vrow').count()).toBeLessThan(60); // windowed, not 186k rows
  await p.getByRole('tab', { name: /Dataset/ }).click();
  expect(await p.locator('.tbl tbody tr').count()).toBeGreaterThanOrEqual(5);
  await p.getByRole('tab', { name: /Ruas struktur/ }).click();
  await expect(p.locator('.empty-card')).toContainText('Belum ada ruas struktur');

  // TEST GSW segment
  await goto(p, 'peta');
  const id = await p.evaluate((l) => (window as any).__gsw.addSegment(l), TEST_LINE);
  expect(id).toBeTruthy();
  const card = p.locator('.struct').first();
  const nums = card.locator('input[type=number]');
  await nums.nth(0).fill(TEST_CREST0_M); await nums.nth(0).blur();
  await nums.nth(1).fill(TEST_START_YEAR); await nums.nth(1).blur();
  await nums.nth(2).fill(TEST_END_YEAR); await nums.nth(2).blur();
  await p.waitForFunction(() => (window as any).__robStructures?.some((s: any) => s.params), null, { timeout: 30000 });
  for (const y of YEARS) { await setYear(p, y); if (y === 2100) await p.screenshot({ path: `${OUT}/v2_peta_dengan_gsw.png` }); }
  await goto(p, 'ringkasan');
  await expect(p.locator('.answer-v')).not.toHaveText('[tahun]');
  await p.waitForFunction(() => (window as any).__analysis.get().base?.every((v: number) => Number.isFinite(v)), null, { timeout: 120000 });
  await expect(p.locator('.areachart')).toContainText('Tahun dipilih');
  await goto(p, 'data');
  await p.getByRole('tab', { name: /Ruas struktur/ }).click();
  await expect(p.locator('.tbl tbody tr')).toHaveCount(1);

  // mobile layout
  await p.setViewportSize({ width: 390, height: 844 });
  await goto(p, 'ringkasan');
  await p.waitForTimeout(500);
  const h = await p.locator('#view-ringkasan').evaluate((e) => e.scrollHeight + 160);
  await p.setViewportSize({ width: 390, height: Math.min(6000, h) });
  await p.waitForTimeout(300);
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392);
  await p.screenshot({ path: `${OUT}/v2_mobile_ringkasan.png` });

  expect(problems).toEqual([]);
});
