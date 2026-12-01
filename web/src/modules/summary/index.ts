// Ringkasan: the executive screen. Every number is computed live for the active scenario (engine + datasets.json).
import { gOfT, slrAt } from '../../core/projections';
import type { Assets, Status } from '../../core/loader';
import { store } from '../../state';
import { escapeHtml } from '../methods/render';
import { analysis, REF_YEARS, type AnalysisState } from '../analysis';
import { registry } from '../gsw/registry';
import { kelClassCounts, type BuildingsData } from '../exposure/logic';
import { KEL0_NAME } from '../data/logic';
import { composeWL, depthToRgba, effectiveTd, gScenario, paletteFromHex, slrSeries, type SlrJson } from '../rob/logic';
import { mapResults, type MapResult } from '../rob/results';
import { layerStatus } from '../../ui/layout';
import { themeColors } from '../../ui/theme';
import { BADGE_CLASS, BADGE_HINT, type BadgeStatus } from '../../ui/badges';
import { computeAnswer } from './answer';
import { AUTHORS, COPYRIGHT } from '../../ui/about';
import {
  SSP_LABEL, SUBSIDENCE_LABEL, areaChartSvg, combineStatus, drivers, headline, landVelStats, nfDec, nfInt, nfSigned, topKel, type VelStats,
} from './logic';

export interface SummaryCtx {
  assets: Assets;
  buildings: BuildingsData | null;
  openUpload(): void;
}

const e = escapeHtml;
const chip = (s: BadgeStatus | null): string => (s ? `<span class="badge ${BADGE_CLASS[s]}" title="${e(BADGE_HINT[s])}">${s}</span>` : '');
const PENDING = '<span class="muted" aria-label="sedang dihitung">…</span>';
const NO_POP = '<span class="muted">belum ada data</span>';
const YEAR_LABEL = (y: number): string => String(y);

export function initSummary(root: HTMLElement, ctx: SummaryCtx): { onShow(): void; refreshTheme(): void } {
  const a = ctx.assets;
  const dem = a.grids.dem, vel = a.grids.vel, sea = a.grids.sea;
  const tide = a.tide as { station?: string; levels_m: Record<string, number> } | undefined;
  const slr = a.slr as (SlrJson & { source?: string; excludes_background_vlm?: boolean }) | undefined;
  const ready = !!(dem && vel && sea && tide && slr);
  const page = document.createElement('div');
  page.className = 'page';
  root.replaceChildren(page);
  if (!ready) {
    page.innerHTML = '<div class="empty-card"><b>Ringkasan belum dapat dihitung</b><p>Data DEM, laju turun, laut, pasut atau kenaikan muka laut tidak termuat. Periksa status berkas di Peta 3D, bagian Rincian teknis.</p></div>';
    return { onShow() { /* nothing to draw */ }, refreshTheme() { /* nothing to draw */ } };
  }
  const velStats: VelStats = landVelStats(vel!.data as Int16Array, sea!.data as Uint8Array);
  const velEntry = a.datasets?.find((d) => d.id === 'vel');
  const kelNames = new Map<number, string>((a.buildings?.kel ?? []).map((k) => [k.kel_id, k.name]));
  kelNames.set(0, KEL0_NAME);
  const kelSlots = Math.max(0, ...(a.buildings?.kel ?? []).map((k) => k.kel_id)) + 1;
  const { width: W, height: H } = dem!.header;

  const st = {
    wl: combineStatus(['tide', 'slr'].map((id) => { const b = layerStatus(a, id); return b === 'Belum ada data' ? undefined : (b as Status); })),
    area: layerStatus(a, 'dem') as BadgeStatus,
    bld: layerStatus(a, 'buildings') as BadgeStatus,
  };

  // ---- persistent mini-map canvas ----
  const mini = document.createElement('canvas');
  mini.width = W; mini.height = H;
  mini.setAttribute('role', 'img');
  let miniKey = '';
  let baseImg: ImageData | null = null;
  let baseTheme = '';
  function drawMini(mr: MapResult | null): void {
    const ctx2 = mini.getContext('2d')!;
    const th = document.documentElement.dataset.theme ?? 'siang';
    const colors = themeColors();
    if (!baseImg || baseTheme !== th) {
      baseImg = ctx2.createImageData(W, H);
      const land = hex(colors.surface1), water = hex(colors.surface2);
      const s = sea!.data as Uint8Array;
      for (let i = 0; i < s.length; i++) { const c = s[i] === 1 ? water : land; const o = i * 4; baseImg.data[o] = c[0]; baseImg.data[o + 1] = c[1]; baseImg.data[o + 2] = c[2]; baseImg.data[o + 3] = 255; }
      baseTheme = th;
      miniKey = '';
    }
    const key = `${th}|${mr ? `${mr.year}|${mr.wetAreaHa}|${mr.wlM}` : 'none'}`;
    if (key === miniKey) return;
    miniKey = key;
    ctx2.putImageData(baseImg, 0, 0);
    if (mr) {
      const flood = document.createElement('canvas'); flood.width = W; flood.height = H;
      const fctx = flood.getContext('2d')!;
      const img = fctx.createImageData(W, H);
      depthToRgba(mr.depth, img.data, paletteFromHex(colors.depth));
      fctx.putImageData(img, 0, 0);
      ctx2.drawImage(flood, 0, 0);
    }
  }
  const hex = (h: string): [number, number, number] => {
    const m = /^#([0-9a-f]{6})$/i.exec(h.trim());
    const n = m ? parseInt(m[1], 16) : 0xeeeeee;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };

  let kelCache: { src: MapResult; rows: ReturnType<typeof topKel> } | null = null;
  function kelRows(mr: MapResult | null): ReturnType<typeof topKel> {
    if (!mr?.buildings || !ctx.buildings) return [];
    if (kelCache?.src === mr) return kelCache.rows;
    const counts = kelClassCounts(mr.buildings.wetIdx, ctx.buildings.cell, ctx.buildings.kel, mr.depth, kelSlots);
    kelCache = { src: mr, rows: topKel(counts, kelNames, 6) };
    return kelCache.rows;
  }

  function render(): void {
    const s = store.get();
    const an: AnalysisState = analysis.get();
    const mr = mapResults.get();
    const wlFor = (pct: string) => (t: number): number => composeWL(tide!.levels_m, slr!, s, pct, t);
    const wl = wlFor(s.percentile);
    const segs = registry.all();
    const ans = computeAnswer(segs, s.structures, vel!.data as Int16Array, wlFor, s.percentile);
    const gswSegs = segs.filter((x) => x.kind === 'gsw33' && s.structures[x.id]);
    const ref = (y: number) => an.ref[y];
    const idx = (y: number): number => an.years.indexOf(y);
    const band = (y: number): string => {
      const i = idx(y);
      return i >= 0 && Number.isFinite(an.p17[i]) && Number.isFinite(an.p83[i]) ? `${nfInt(an.p17[i])}–${nfInt(an.p83[i])}` : '…';
    };
    const a26 = ref(2026)?.areaHa ?? null, a100 = ref(2100)?.areaHa ?? null;
    const base2100 = an.base && Number.isFinite(an.base[an.base.length - 1]) ? an.base[an.base.length - 1] : null;

    // -- scenario chips
    const tideM = tide!.levels_m[s.tide];
    const chips = [SSP_LABEL[s.ssp], `Persentil ${s.percentile.slice(1)}`, `Pasut ${s.tide} (${nfSigned(tideM)} m)`,
      `Penurunan tanah: ${SUBSIDENCE_LABEL[s.subsidence]}`, gswSegs.length ? `Dengan GSW (${ans.activeCount} aktif dari ${gswSegs.length} ruas)` : 'Tanpa GSW'];
    const scn = `<div class="scn"><span>Skenario aktif</span>${chips.map((c) => `<span class="chip">${e(c)}</span>`).join('')}<a class="btn btn-ghost" href="#/peta">Ubah skenario</a></div>`;

    // -- hero
    const wl2100 = wl(2100);
    const pg = `Rentang ketidakpastian kenaikan muka laut (p17–p83) pada 2100: ${band(2100)} ha. Muka air rencana mencapai ${nfDec(Math.abs(wl2100))} m ${wl2100 < 0 ? 'di bawah' : 'di atas'} MSL` +
      (velStats.medianMmYr !== null ? `, sementara tanah di wilayah ini ${velStats.medianMmYr < 0 ? 'turun' : 'naik'} dengan median ${nfInt(Math.abs(velStats.medianMmYr))} mm per tahun (median sel darat berdata).` : '.');
    const hero1 = headline({ area2026: a26, area2100: a100, hasGsw: an.hasGsw && gswSegs.length > 0, base2100 });

    // -- answer card
    const answerStatus = combineStatus([
      ...gswSegs.filter((x) => s.structures[x.id]).map((x) => x.status), st.wl ?? undefined,
    ]);
    let answer: string;
    if (!ans.activeCount) {
      const incomplete = gswSegs.length ? `${gswSegs.length} ruas belum lengkap: isi tinggi puncak C₀ dan tahun selesai di Peta 3D.` : 'Belum bisa dihitung: trase, tinggi puncak C₀, dan tahun selesai GSW belum dimasukkan.';
      answer = `<div class="answer-v empty" aria-label="tahun belum diketahui">[tahun]</div><p>${e(incomplete)}</p>`;
    } else {
      const crest = ans.crestMin === ans.crestMax ? `${nfDec(ans.crestMin!, 1)} m` : `${nfDec(ans.crestMin!, 1)}–${nfDec(ans.crestMax!, 1)} m`;
      const end = ans.endMin === ans.endMax ? `${ans.endMin}` : `${ans.endMin}–${ans.endMax}`;
      const ctxLine = `Dengan C₀ = ${crest}, selesai ${end}, ${SSP_LABEL[s.ssp]} ${s.percentile}. Status ${chip(answerStatus)}`;
      if (ans.firstYear !== null) {
        const rg = `Rentang p83–p17: ${ans.p83Year ?? '> 2100'}–${ans.p17Year ?? '> 2100'}.`;
        answer = `<div class="answer-v" style="color:var(--danger)">${ans.firstYear}</div><p>Tahun pertama ruas ${e(ans.firstId ?? '')} terlimpas (F &lt; 0); aman sampai ${ans.firstYear - 1}. ${rg}</p><p>${ctxLine}</p>`;
      } else {
        const rg2 = ans.p83Year !== null ? ` Pada p83 ruas pertama terlimpas ${ans.p83Year}.` : '';
        answer = `<div class="answer-v">&gt; 2100</div><p>Tidak ada ruas GSW yang terlimpas sampai 2100 pada skenario ini (${s.percentile}).${rg2}</p><p>${ctxLine}</p>`;
      }
    }

    // -- per-year table
    const cells = (f: (y: number) => string, cls = ''): string => REF_YEARS.map((y) => `<td class="${cls}">${f(y)}</td>`).join('');
    const wlRow = cells((y) => nfDec(wl(y)));
    const areaRow = cells((y) => (ref(y) ? nfInt(ref(y)!.areaHa) : PENDING), 'strong');
    const rangeRow = cells((y) => band(y), 'dim');
    const bldRow = cells((y) => (ref(y)?.counts ? nfInt(ref(y)!.counts!.total) : ref(y) ? NO_POP : PENDING));
    const deepRow = cells((y) => (ref(y)?.counts ? nfInt(ref(y)!.counts!.gt1) : ref(y) ? NO_POP : PENDING));
    const popRow = cells((y) => (ref(y)?.popExposed != null ? nfInt(ref(y)!.popExposed!) : ref(y) ? NO_POP : PENDING), 'dim');
    const table = `<div class="tblscroll"><table class="yt"><caption class="sr-only">Indikator pada tahun acuan 2026, 2050 dan 2100</caption><thead><tr><th scope="col">Indikator</th>` +
      `${REF_YEARS.map((y) => `<th scope="col" class="yr">${YEAR_LABEL(y)}</th>`).join('')}<th scope="col">Status data</th></tr></thead><tbody>` +
      `<tr><th scope="row" data-methods="wl">Muka air WL(t), m MSL</th>${wlRow}<td>${chip(st.wl)}</td></tr>` +
      `<tr><th scope="row" data-methods="flood">Luas tergenang, ha</th>${areaRow}<td>${chip(st.area)}</td></tr>` +
      `<tr><th scope="row" data-methods="wl">Rentang p17–p83, ha</th>${rangeRow}<td></td></tr>` +
      `<tr><th scope="row" data-methods="exposure">Bangunan tergenang</th>${bldRow}<td>${chip(st.bld)}</td></tr>` +
      `<tr><th scope="row" data-methods="exposure">dengan kedalaman lebih dari 1 m</th>${deepRow}<td></td></tr>` +
      `<tr><th scope="row" data-methods="exposure">Penduduk terpapar</th>${popRow}<td></td></tr></tbody></table></div>`;

    // -- chart
    const overtop = ans.activeCount ? ans.firstYear : null;
    const svg = areaChartSvg({
      years: an.years, p17: an.p17, p83: an.p83, active: an.active, base: an.base, selectedYear: s.year, overtopYear: overtop, percentileLabel: s.percentile,
    });
    const chartNote = gswSegs.length && an.hasGsw
      ? `Garis biru = dengan GSW (${s.percentile}); garis putus-putus = tanpa GSW. Garis merah = tahun pertama ruas terlimpas.`
      : 'Kurva tanpa GSW. Setelah ruas GSW dimasukkan, kurva dengan GSW dan tahun pertama terlimpas tampil di grafik ini.';

    // -- drivers
    const slrM = slrAt(slrSeries(slr!, s.ssp, s.percentile), 2100);
    const tdEff = effectiveTd(dem!.header.epoch, s.td);
    const g2100 = gOfT(2100, tdEff, gScenario(s));
    const slrTd = slrAt(slrSeries(slr!, s.ssp, s.percentile), tdEff);
    const d = drivers(tide!.levels_m[s.tide], slrM, s.eta, velStats.medianMmYr, g2100, slrTd);
    const gTxt = Number.isInteger(g2100) ? String(g2100) : nfDec(g2100, 1);
    const slrSrc = (slr!.source ?? 'AR6').split(',')[0].replace('IPCC ', '');
    const vlm = slr!.excludes_background_vlm ? ', tanpa VLM' : '';
    const seg = (w: number, color: string, title: string): string => (w > 0 ? `<div style="width:${(w * 100).toFixed(1)}%;background:${color}" title="${e(title)}"></div>` : '');
    const drv = `<div class="drv"><div class="drv-row"><div class="drv-head"><span>Kenaikan muka laut ΔSLR${s.eta ? ' + η' : ''}</span><b>${nfSigned(d.riseM)} m</b></div>` +
      `<div class="drv-bar" style="width:${(d.fracRise * 100).toFixed(1)}%">${seg(d.fracSlr, 'var(--d2)', `ΔSLR ${nfDec(d.slrM)} m`)}${seg(d.fracEta, 'var(--oker)', `Tambahan η ${nfDec(d.etaM)} m`)}</div>` +
      `<div class="drv-cap"><span>ΔSLR ${nfDec(d.slrM)} m (${e(slrSrc)}${vlm}) di atas pasut ${e(s.tide)} ${nfSigned(d.tideM)} m (${e(tide!.station ?? 'stasiun pasut')}); muka air ${nfSigned(d.wlM)} m MSL</span></div></div>` +
      (d.subsidenceM === null ? '' : `<div class="drv-row"><div class="drv-head"><span>Tanah ${d.subsidenceM < 0 ? 'turun' : 'naik'}, median wilayah (${nfSigned(velStats.medianMmYr!, 0)} mm/thn × (t − t_d) = ${gTxt} thn)</span><b>${nfSigned(d.subsidenceM)} m</b></div>` +
        `<div class="drv-bar"><div style="width:${(d.fracSub * 100).toFixed(1)}%;background:var(--oker)"></div></div>` +
        `<div class="drv-cap"><span>${e(velEntry?.title ?? 'Laju turun tanah')}${velEntry?.owner ? `; ${e(velEntry.owner)}` : ''}; titik terburuk ${nfSigned(velStats.minMmYr!, 0)} mm/thn.</span></div></div>`) +
      (d.ratio === null ? '' : `<p class="muted small">Pada 2100, penurunan tanah (median) setara ${nfInt(d.ratio * 100)}% dari kenaikan muka laut pada periode yang sama (${nfInt(tdEff)}–2100: ${nfSigned(d.riseSinceTdM)} m${s.eta ? ', termasuk η' : ''}).</p>`) + '</div>';

    // -- kelurahan
    const rows = kelRows(mr);
    const maxWet = rows[0]?.wet ?? 1;
    const kelHtml = ctx.buildings
      ? (rows.length ? rows.map((r) => `<div class="kelrow"><span>${e(r.name)}</span><span class="track"><i style="width:${((r.wet / maxWet) * 100).toFixed(1)}%"></i></span><span class="v">${nfInt(r.wet)}</span></div>`).join('')
        : `<p class="muted">${mr ? 'Tidak ada bangunan tergenang pada tahun ini.' : 'Menghitung…'}</p>`)
      : '<p class="muted">Data bangunan tidak tersedia.</p>';

    page.setAttribute('aria-busy', String(!a100));
    page.innerHTML = scn +
      `<section class="hero"><div class="hero-text"><h1>${e(hero1)}</h1><p data-methods="flood">${e(pg)}</p></div>` +
      `<div class="answer"><div class="answer-q" data-methods="crest">Sampai tahun berapa GSW 3.3 melindungi?</div>${answer}` +
      `<div class="answer-act"><a class="btn btn-primary lg" href="#/peta">Gambar ruas GSW</a><button type="button" class="btn btn-ghost lg" data-act="upload">Unggah GeoJSON</button></div></div></section>` +
      `<section class="sec" aria-labelledby="h-tahun"><h2 id="h-tahun">Per tahun acuan</h2>${table}</section>` +
      `<section class="grid2"><figure class="fig"><figcaption><span class="fig-title" data-methods="flood">Luas tergenang per tahun</span><span class="hint">garis = ${e(s.percentile)}, pita = p17–p83</span></figcaption>${svg}<p class="muted small">${e(chartNote)}</p></figure>` +
      `<figure class="fig"><figcaption><span class="fig-title">Sebaran genangan ${s.year}</span><a href="#/peta" class="small" style="font-weight:600">Buka di Peta 3D</a></figcaption>` +
      `<a class="minimap" href="#/peta" data-slot="mini" aria-label="Buka peta genangan ${s.year} di Peta 3D"></a>` +
      `<div class="legrow" data-methods="flood"><span><i class="sw" style="background:var(--d1)"></i>kurang dari 0,3 m</span><span><i class="sw" style="background:var(--d2)"></i>0,3–1 m</span><span><i class="sw" style="background:var(--d3)"></i>lebih dari 1 m</span>${chip(st.area)}</div></figure></section>` +
      `<section class="grid2 even"><div class="sec"><h2 data-methods="zg">Apa yang mendorong genangan 2100</h2>${drv}</div>` +
      `<div class="sec"><div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px"><h2 data-methods="exposure">Kelurahan paling terdampak, ${s.year}</h2><a href="#/data" class="small" style="font-weight:600">Semua kelurahan</a></div>` +
      `<div class="small muted">Bangunan tergenang (Dinas CKTRP, ${chip(st.bld)})</div>${kelHtml}</div></section>` +
      `<footer class="pagefoot"><span>Arti status:</span>${chip('Nyata')}<span>data terukur dengan sumber</span>${chip('Indikatif')}<span>sumber terbuka, belum diverifikasi lapangan</span>${chip('Sintetis')}<span>asumsi atau tanpa ikatan datum</span></footer>` +
      `<p class="small muted" style="margin:12px 0 0">${COPYRIGHT} · Disusun oleh ${AUTHORS.join('; ')}</p>`;

    const slot = page.querySelector<HTMLElement>('[data-slot="mini"]')!;
    drawMini(mr);
    mini.setAttribute('aria-label', `Peta genangan ${s.year}, wilayah studi Cilincing–Marunda`);
    slot.append(mini);
    if (!mr) { const em = document.createElement('div'); em.className = 'empty'; em.textContent = 'Memuat peta genangan…'; slot.append(em); }
    page.querySelector<HTMLButtonElement>('[data-act="upload"]')!.addEventListener('click', () => ctx.openUpload());
  }

  let dirty = true;
  let raf = 0;
  const visible = (): boolean => !root.hidden;
  const request = (): void => {
    if (!visible()) { dirty = true; return; }
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; dirty = false; render(); });
  };
  store.subscribe(request);
  registry.subscribe(request);
  analysis.subscribe(request);
  mapResults.subscribe(request);
  render();
  return {
    onShow() { if (dirty) request(); },
    refreshTheme() { baseImg = null; miniKey = ''; request(); },
  };
}
