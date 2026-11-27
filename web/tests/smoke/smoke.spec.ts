// Smoke test (T14): screenshots for 2026/2050/2100 with and without a GSW; fails on ANY console/page error
// and on any HTTP >= 400 from our own origin (optional assets are skipped via datasets.json, so zero 404s expected).
// The GSW below is a TEST segment: TEST_* values exist only in this script to exercise the UI. They are NOT design
// parameters and are not app defaults.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const OUT = '../docs/screenshots';
const TEST_LINE = [[106.93, -6.105], [106.96, -6.10], [106.99, -6.105]]; // TEST ONLY
const TEST_CREST0_M = '3'; // TEST ONLY
const TEST_START_YEAR = '2027'; // TEST ONLY
const TEST_END_YEAR = '2030'; // TEST ONLY
const YEARS = [2026, 2050, 2100];

async function setYear(p: Page, y: number): Promise<void> {
  await p.locator('.timeline input[type=range]').fill(String(y));
  await p.waitForFunction((yy) => (window as any).__robLast?.year === yy, y, { timeout: 60000 });
  await p.waitForTimeout(1500);
}

test('smoke: 2026/2050/2100 with and without GSW, no console errors, no 404', async ({ page: p }) => {
  mkdirSync(OUT, { recursive: true });
  const problems: string[] = [];
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  p.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  p.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith('http://localhost:5199')) problems.push(`HTTP ${r.status()} ${r.url()}`); });

  await p.goto('/');
  await p.waitForFunction(() => (window as any).viewer && (window as any).__robLast && (window as any).__gsw, null, { timeout: 60000 });
  await expect(p.locator('.banner')).toContainText('DEM Sintetis, bukan untuk keputusan');
  // every layer row has a status badge
  const rows = p.locator('ul.layers li');
  expect(await rows.count()).toBeGreaterThanOrEqual(8);
  expect(await p.locator('ul.layers li .badge').count()).toBe(await rows.count());

  for (const y of YEARS) {
    await setYear(p, y);
    await p.screenshot({ path: `${OUT}/smoke_${y}_tanpa_gsw.png` });
  }

  // demo presets
  await p.locator('button[data-preset="demo3"]').click();
  await p.waitForFunction(() => (window as any).__robLast?.year === 2100);
  expect(await p.locator('select[data-ctl="ssp"]').inputValue()).toBe('ssp585');
  await p.locator('button[data-preset="demo1"]').click();
  await p.waitForFunction(() => (window as any).__robLast?.year === 2026);
  expect(await p.locator('select[data-ctl="tide"]').inputValue()).toBe('HAT');
  await p.locator('button[data-preset="demo2"]').click();
  await p.waitForFunction(() => (window as any).__robLast?.year === 2050);

  // Tentang page
  await p.evaluate(() => { location.hash = '#/tentang'; });
  await expect(p.locator('.ab-banner')).toBeVisible();
  await expect(p.locator('.mt-body a[href="#/metode"]')).toBeVisible();
  await p.screenshot({ path: `${OUT}/smoke_tentang.png` });
  await p.locator('.mt-overlay:not([hidden]) .mt-close').click();

  // TEST GSW segment
  const id = await p.evaluate((l) => (window as any).__gsw.addSegment(l), TEST_LINE);
  expect(id).toBeTruthy();
  const card = p.locator('.struct').first();
  const nums = card.locator('input[type=number]');
  await nums.nth(0).fill(TEST_CREST0_M); await nums.nth(0).blur();
  await nums.nth(1).fill(TEST_START_YEAR); await nums.nth(1).blur();
  await nums.nth(2).fill(TEST_END_YEAR); await nums.nth(2).blur();
  await p.waitForFunction(() => (window as any).__robStructures?.some((s: any) => s.params), null, { timeout: 30000 });

  for (const y of YEARS) {
    await setYear(p, y);
    await p.screenshot({ path: `${OUT}/smoke_${y}_dengan_gsw.png` });
  }

  expect(problems).toEqual([]);
});
