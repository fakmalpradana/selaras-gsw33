// Usage: node scripts/screenshot-t09.mjs [url] [out]  (dev server must be running)
import { chromium } from '@playwright/test';
const url = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? '../docs/screenshots/t09_2026_hat.png';
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text()); });
await p.goto(url);
await p.waitForFunction(() => (window).viewer && document.querySelectorAll('select').length >= 5, null, { timeout: 30000 });
await p.locator('select').nth(2).selectOption('HAT');
await p.waitForTimeout(6000);
await p.waitForTimeout(8000); // chart series + imagery
console.log(await p.evaluate(() => JSON.stringify((window).__robLast)));
console.log(await p.locator('.ind').innerText());
await p.screenshot({ path: out });
console.log('mt-btn count', await p.locator('.mt-btn').count(), 'tide select', await p.locator('select').nth(2).inputValue());
await p.locator('.mt-btn').first().click();
await p.waitForTimeout(800);
await p.screenshot({ path: out.replace('t09_2026_hat', 't12_drawer') });
await b.close();
