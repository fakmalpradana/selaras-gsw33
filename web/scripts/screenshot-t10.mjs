// Usage: PW_CHANNEL=chrome node scripts/screenshot-t10.mjs [url] [outdir]  (dev server must be running)
// TEST VALUES ONLY (TEST_CREST0_M, TEST_END_YEAR, TEST_LINE): they exist in this script to exercise the UI and are
// NOT defaults of the app. The segment is labelled as a test segment (status Sintetis in the app).
import { chromium } from '@playwright/test';
const url = process.argv[2] ?? 'http://localhost:5173/';
const outDir = process.argv[3] ?? '../docs/screenshots';
const TEST_CREST0_M = '3';
const TEST_END_YEAR = '2030';
const TEST_LINE = [[106.93, -6.105], [106.96, -6.10], [106.99, -6.105]];
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
p.on('pageerror', (e) => console.log('page error:', e.message));
await p.goto(url);
await p.waitForFunction(() => window.viewer && window.__gsw && document.querySelectorAll('select').length >= 5, null, { timeout: 30000 });
await p.waitForTimeout(3000);
const id = await p.evaluate((l) => window.__gsw.addSegment(l), TEST_LINE);
console.log('segment', id);
await p.waitForTimeout(1500);
console.log('incomplete inputs ->', JSON.stringify(await p.evaluate(() => window.__robStructures)));
const card = p.locator('.struct').first();
await card.locator('input[type=number]').nth(0).fill(TEST_CREST0_M); await card.locator('input[type=number]').nth(0).blur();
await card.locator('input[type=number]').nth(2).fill(TEST_END_YEAR); await card.locator('input[type=number]').nth(2).blur();
await p.waitForTimeout(2500);
console.log('complete inputs ->', JSON.stringify(await p.evaluate(() => window.__robStructures)));
console.log(await p.locator('.gswind').innerText());
await p.screenshot({ path: `${outDir}/t10_segment.png` });
await p.locator('.timeline input[type=range]').fill('2100');
await p.waitForTimeout(3000);
console.log(await p.locator('.gswind').innerText());
await p.screenshot({ path: `${outDir}/t10_2100.png` });
await p.locator('label.check:has-text("Mode bandingkan") input').check();
await p.waitForTimeout(5000);
console.log(JSON.stringify(await p.evaluate(() => window.__robLast)));
await p.screenshot({ path: `${outDir}/t10_compare.png` });
await b.close();
