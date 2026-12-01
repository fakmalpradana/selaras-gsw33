// Usage: PW_CHANNEL=chrome node scripts/v3-verify.mjs [url]   (dev server must run). Writes docs/screenshots/v3_*.png and prints measurements.
import { chromium } from '@playwright/test';
import { statSync } from 'node:fs';
const url = process.argv[2] ?? 'http://localhost:5184/';
const OUT = '../docs/screenshots';
const b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, reducedMotion: 'reduce' });
const p = await ctx.newPage();
const problems = [];
p.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
p.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
await p.goto(url + '#/peta');
await p.waitForFunction(() => window.viewer && window.__gsw && window.__analysis?.get().ref[2100] && window.__robLast, null, { timeout: 180000 });
const setYear = async (y) => { await p.locator('.timeline input[type=range]').fill(String(y)); await p.waitForFunction((yy) => window.__robLast?.year === yy && window.__exposure?.counts, y, { timeout: 120000 }); await p.waitForTimeout(1500); };
const view = (lon, lat, h, pitch = -45, heading = 0) => p.evaluate(([lo, la, hh, pi, he]) => { const C = window.viewer.camera; const C3 = C.position.constructor; const r = Math.PI / 180; C.setView({ destination: C3.fromDegrees(lo, la, hh), orientation: { heading: he * r, pitch: pi * r, roll: 0 } }); window.viewer.scene.requestRender(); }, [lon, lat, h, pitch, heading]);
const heapMB = async () => { const c = await ctx.newCDPSession(p); await c.send('HeapProfiler.collectGarbage'); await c.detach(); return p.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1048576)); };
const heap0 = await heapMB();
await setYear(2050);
const c50 = await p.evaluate(() => window.__exposure.counts);
await setYear(2100);
const c100 = await p.evaluate(() => window.__exposure.counts);
console.log('counts 2050', JSON.stringify(c50), '2100', JSON.stringify(c100));
await p.locator('.lyr[data-layer=buildings] input').check();
await p.waitForFunction(() => window.__lod1Stats, null, { timeout: 240000 });
console.log('lod1 stats', JSON.stringify(await p.evaluate(() => window.__lod1Stats)));
await p.waitForTimeout(2000);
console.log('heap MB before LOD1 (after GC)', heap0, 'after build (after GC)', await heapMB());
await p.locator('.lyr[data-layer=walls] input').uncheck();
await view(106.93, -6.13, 700, -35, 90);
await p.waitForTimeout(4000);
console.log('codes at 2100 (dry,c0,c1,c2,sel,dryNoH)', await p.evaluate(() => window.__lod1Codes()));
await p.screenshot({ path: `${OUT}/v3_lod1_cilincing_2100.png` });
const fps = (t) => p.evaluate((ms) => new Promise((res) => { const v = window.viewer; const C3 = v.camera.position.constructor; const tgt = C3.fromDegrees(106.93, -6.13, 0); let n = 0; const t0 = performance.now(); const r = Math.PI / 180; const tick = () => { n++; const k = (performance.now() - t0) / 1000; v.camera.lookAt(tgt, { heading: (90 + k * 20) * r, pitch: -35 * r, range: 700 }); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else { v.camera.lookAtTransform(v.camera.transform.constructor.IDENTITY); res(n / ((performance.now() - t0) / 1000)); } }; requestAnimationFrame(tick); }), t);
console.log('fps orbit LOD1 on (swiftshader, 1440x900)', (await fps(6000)).toFixed(1));
// picking
await view(106.93, -6.13, 700, -35, 90);
await p.waitForTimeout(2500);
const box = await p.locator('.cesium-host').boundingBox();
let picked = false;
for (const [dx, dy] of [[0, 0], [30, 20], [-40, 30], [60, -20], [-80, 60], [100, 40], [20, 90]]) {
  await p.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
  await p.waitForTimeout(700);
  if ((await p.locator('.readout').innerText()).includes('Tinggi')) { picked = true; break; }
}
console.log('picked building:', picked, JSON.stringify((await p.locator('.readout').innerText()).replace(/\n/g, ' | ')));
await p.screenshot({ path: `${OUT}/v3_lod1_pick.png` });
// colours update during Putar 2095 -> 2100
await p.evaluate(() => { location.hash = '#/peta'; });
await setYear(2090);
const codes90 = await p.evaluate(() => window.__lod1Codes());
await p.locator('.timeline .btn-primary').click();
const t0 = Date.now();
await p.waitForFunction(() => window.__robLast?.year === 2100, null, { timeout: 240000 });
await p.waitForTimeout(1500);
const codes100 = await p.evaluate(() => window.__lod1Codes());
console.log('Putar 2090->2100 ms', Date.now() - t0, 'codes 2090', codes90, 'codes 2100', codes100, 'wet2090 vs 2100', codes90.slice(1, 4).reduce((a, c) => a + c, 0), codes100.slice(1, 4).reduce((a, c) => a + c, 0));
console.log('lod1 update ms (last step)', await p.evaluate(() => window.__lod1UpdateMs));
// baseline: LOD1 off
await p.locator('.lyr[data-layer=buildings] input').uncheck(); await p.waitForTimeout(800);
console.log('fps orbit LOD1 off', (await fps(4000)).toFixed(1));
await setYear(2090);
const t1 = Date.now();
await p.locator('.timeline .btn-primary').click();
await p.waitForFunction(() => window.__robLast?.year === 2100, null, { timeout: 240000 });
console.log('Putar 2090->2100 ms with LOD1 off', Date.now() - t1);
await p.locator('.lyr[data-layer=buildings] input').check(); await p.waitForTimeout(2500);
// wet only
await p.locator('.lyr-sub input').check(); await p.waitForTimeout(1500);
await p.screenshot({ path: `/tmp/v3_wetonly.png` });
await p.locator('.lyr-sub input').uncheck();
// exports (Peta exposure panel)
for (const [lbl, ext] of [['CSV', 'csv'], ['GeoJSON', 'geojson']]) {
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: new RegExp(`Unduh bangunan terdampak \\(${lbl}\\)`) }).first().click()]);
  const path = `/tmp/v3_export.${ext}`; await dl.saveAs(path);
  console.log('export', lbl, dl.suggestedFilename(), statSync(path).size, 'bytes');
}
// AOI + draw tool
await p.evaluate(() => { const v = window.viewer; v.camera.flyHome?.(0); });
await p.locator('.zoom button[aria-label="Kembali ke AOI"]').click();
await p.waitForTimeout(2500);
await p.getByRole('button', { name: 'Gambar ruas' }).click();
await p.waitForTimeout(800);
await p.screenshot({ path: `${OUT}/v3_aoi_draw.png` });
// click outside AOI: west of the boundary
await view(106.86, -6.12, 4000, -90, 0);
await p.waitForTimeout(1500);
await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
await p.waitForTimeout(600);
console.log('outside click hint:', await p.locator('.maptoast').innerText().catch(() => '(no toast)'), '|', await p.locator('.struct, .field-note').filter({ hasText: 'di luar batas AOI' }).first().innerText().catch(() => '(no hint)'));
console.log('pts vs inAoi', await p.evaluate(() => [[106.86, -6.12], [106.93, -6.13], [106.975, -6.1]].map((q) => window.__gsw.inAoi(q))));
await p.keyboard.press('Escape');
// Data tab
await p.evaluate(() => { location.hash = '#/data'; });
await p.getByRole('tab', { name: /Bangunan/ }).click();
await p.waitForTimeout(1500);
console.log('data note:', await p.locator('.tools-note').last().innerText());
await p.screenshot({ path: `${OUT}/v3_data_bangunan.png` });
await p.locator('.vhead button').nth(4).click(); await p.waitForTimeout(600);
const firstRow = await p.locator('.vrow').first().innerText();
console.log('first row after sort by depth', JSON.stringify(firstRow.replace(/\n/g, ' | ')));
await p.locator('.vrow').nth(3).click();
await p.waitForTimeout(2500);
console.log('after row click hash', await p.evaluate(() => location.hash), 'readout', JSON.stringify((await p.locator('.readout').innerText()).replace(/\n/g, ' | ')));
await p.screenshot({ path: `/tmp/v3_rowclick.png` });
// mobile
await p.setViewportSize({ width: 393, height: 852 });
await p.waitForTimeout(1200);
await view(106.93, -6.13, 700, -35, 90);
await p.waitForTimeout(3500);
await p.screenshot({ path: `${OUT}/v3_mobile_peta.png` });
await p.locator('.dock-handle').click(); await p.getByRole('button', { name: 'Lapisan' }).click(); await p.waitForTimeout(800);
await p.screenshot({ path: `/tmp/v3_mobile_layers.png` });
console.log('problems', problems);
await b.close();
