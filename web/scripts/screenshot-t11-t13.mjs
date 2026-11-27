// Usage: PW_CHANNEL=chrome node scripts/screenshot-t11-t13.mjs [url] [outdir]  (dev server must be running)
// Writes docs/screenshots/t11_2050.png and t13_profile.png. TEST_PROFILE_* are screenshot-only coordinates
// (a line across the Marunda coast, sea -> inland); they are not app defaults.
import { chromium } from '@playwright/test';
const url = process.argv[2] ?? 'http://localhost:5173/';
const outDir = process.argv[3] ?? '../docs/screenshots';
const TEST_PROFILE_A = [106.965, -6.083]; // sea
const TEST_PROFILE_B = [106.965, -6.125]; // inland
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
p.on('pageerror', (e) => console.log('page error:', e.message));
await p.goto(url);
await p.waitForFunction(() => window.viewer && window.__profile && document.querySelectorAll('select').length >= 5, null, { timeout: 30000 });
await p.waitForTimeout(3000);
for (const y of ['2026', '2050', '2100']) {
  await p.locator('.timeline input[type=range]').fill(y);
  await p.waitForTimeout(3000);
  await p.locator('label.check:has-text("Tampilkan bangunan terdampak") input').check();
  await p.waitForTimeout(3500);
  console.log(y, JSON.stringify(await p.evaluate(() => ({ e: window.__exposure && { drawn: window.__exposure.drawn, workerTotal: window.__exposure.workerTotal, diff: window.__exposure.diff, counts: window.__exposure.counts } }))));
  if (y === '2050') {
    await p.screenshot({ path: `${outDir}/t11_2050.png` });
  }
  await p.locator('label.check:has-text("Tampilkan bangunan terdampak") input').uncheck();
}
await p.locator('.timeline input[type=range]').fill('2050');
await p.waitForTimeout(2000);
await p.evaluate(([a, c]) => window.__profile.setLine(a, c), [TEST_PROFILE_A, TEST_PROFILE_B]);
await p.waitForTimeout(1500);
console.log(await p.locator('.profdrawer').innerText());
await p.screenshot({ path: `${outDir}/t13_profile.png` });
await p.locator('.timeline input[type=range]').fill('2100');
await p.waitForTimeout(1500);
console.log(JSON.stringify(await p.evaluate(() => { const l = window.__profileLast; return { year: l.year, wlM: l.wlM, g: l.g }; })));
await b.close();
