// GSW module: draw/edit structure segments, Cesium walls, freeboard indicators, GeoJSON export.
import {
  CallbackProperty, Cartesian3, Cartographic, Color, Math as CMath, PolylineDashMaterialProperty, ScreenSpaceEventHandler,
  ScreenSpaceEventType, type Entity, type Viewer,
} from 'cesium';
import { AOI, GRID } from '../../core/aoi';
import { pointInParts } from '../../core/geo';
import { validate } from '../../core/contracts';
import { crestHeight } from '../../core/projections';
import type { Assets } from '../../core/loader';
import { addStructure, removeStructure, setStructure, store, emptyStructure, type AppState, type StructureState } from '../../state';
import type { GswPanel } from '../../ui/layout';
import { createBadge } from '../../ui/badges';
import { mapMode } from '../../ui/mode';
import { themeColors } from '../../ui/theme';
import { composeWL, type SlrJson } from '../rob/logic';
import {
  OUTSIDE_AOI_MSG, incompleteReason, nextSegmentId, validateStructureUpload, rasterizePolyline, segmentIndicator, settlementDefault, toParams, toStructuresGeoJSON,
  wallPhase, type LonLat, type Segment, type WallPhase,
} from './logic';
import { registry } from './registry';

const nf = (v: number, d = 2) => v.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Number input whose cleared value is stored as null, never 0. */
function nullableNum(label: string, step: string, methods: string, on: (v: number | null) => void, note?: string): { root: HTMLElement; input: HTMLInputElement } {
  const input = el('input');
  input.type = 'number'; input.step = step;
  input.addEventListener('change', () => {
    if (input.value.trim() === '') { on(null); return; }
    const v = Number(input.value);
    on(Number.isFinite(v) ? v : null);
  });
  const root = el('label', 'field');
  root.dataset.methods = methods;
  root.append(el('span', 'field-label', label), input);
  if (note) root.append(el('p', 'field-note', note));
  return { root, input };
}

/** Wall / line colours from the active theme: ok = --ok, overtopped = --danger (the only red on screen), unbuilt = muted. */
function phaseColor(phase: WallPhase): Color {
  const c = themeColors();
  switch (phase) {
    case 'ok': return Color.fromCssColorString(c.ok).withAlpha(0.7);
    case 'overtopped': return Color.fromCssColorString(c.danger).withAlpha(0.8);
    default: return Color.fromCssColorString(c.muted).withAlpha(0.15); // planned (t < e_k) / incomplete
  }
}

export function initGsw(viewer: Viewer, panel: GswPanel, assets: Assets): { refreshTheme(): void } {
  const noop = { refreshTheme() { /* no module */ } };
  const dem = assets.grids.dem;
  const vel = assets.grids.vel;
  const tide = assets.tide as { levels_m: Record<string, number> } | undefined;
  const slr = assets.slr as SlrJson | undefined;
  if (!dem) {
    panel.drawBtn.disabled = true;
    panel.hint.textContent = 'DEM tidak termuat; modul GSW nonaktif.';
    return noop;
  }
  const { width: W, height: H, cell_m } = dem.header;
  const velData = (vel?.data as Int16Array | undefined) ?? new Int16Array(W * H).fill(-32768);
  const velStatus = vel?.header.status ?? 'Sintetis';

  // ---- seed geometry from structures.geojson (when present) ----
  if (assets.structures) {
    const list: Segment[] = [];
    for (const f of assets.structures.features) {
      const p = f.properties;
      const coords = f.geometry.coordinates as LonLat[];
      list.push({
        id: p.id, kind: p.kind, segment: p.segment, status: p.status, coords,
        widthM: p.width_m, drawn: false, cells: Uint32Array.from(rasterizePolyline(coords, GRID)),
      });
    }
    registry.setMany(list);
  }

  const rasterize = (coords: LonLat[]): Uint32Array => Uint32Array.from(rasterizePolyline(coords, GRID));
  function addSegment(coords: LonLat[]): string | null {
    const cells = rasterize(coords);
    if (cells.length === 0) return null;
    const ids = new Set([...Object.keys(store.get().structures), ...registry.all().map((s) => s.id)]);
    const { id, segment } = nextSegmentId(ids);
    registry.set({ id, kind: 'gsw33', segment, status: 'Sintetis', coords, widthM: cell_m, drawn: true, cells });
    addStructure(id, emptyStructure());
    return id;
  }

  // ---- Cesium walls ----
  const entities = new Map<string, Entity>();
  function ensureEntity(seg: Segment): Entity {
    let e = entities.get(seg.id);
    if (e) return e;
    const flat = seg.coords.flatMap((c) => [c[0], c[1]]);
    const positions = Cartesian3.fromDegreesArray(flat);
    e = viewer.entities.add({
      id: `gsw-${seg.id}`,
      name: `Ruas ${seg.id}`,
      polyline: { positions, width: 3, material: Color.fromCssColorString(themeColors().accent) },
      wall: { positions, maximumHeights: seg.coords.map(() => 0), minimumHeights: seg.coords.map(() => 0), material: phaseColor('planned'), show: false },
    });
    entities.set(seg.id, e);
    return e;
  }
  const wlAt = (s: AppState) => (t: number): number => composeWL(tide!.levels_m, slr!, s, s.percentile, t);

  function updateWalls(): void {
    const s = store.get();
    const segs = registry.all();
    for (const [id, e] of entities) if (!segs.some((x) => x.id === id)) { viewer.entities.remove(e); entities.delete(id); }
    const wl = tide && slr ? wlAt(s) : null;
    for (const seg of segs) {
      const e = ensureEntity(seg);
      const st = s.structures[seg.id];
      if (!st) { e.show = false; continue; }
      e.show = panel.wallsToggle.checked;
      const params = toParams(st, seg.cells, velData);
      const phase = wl ? wallPhase(st, params, s.year, wl(s.year)) : params ? 'ok' : 'incomplete';
      // Height C_k(t) (m MSL, drawn on an ellipsoid scene: no terrain offset). Before e_k: crest0 as built, transparent.
      const c = params ? (crestHeight(params, s.year) ?? params.crest0M) : st.crest0_m;
      const wall = e.wall!;
      if (c === null || c === undefined) { wall.show = false as never; } else {
        const h = Math.max(c, 0);
        wall.show = true as never;
        wall.maximumHeights = seg.coords.map(() => h) as never;
        wall.minimumHeights = seg.coords.map(() => 0) as never;
        wall.material = phaseColor(phase) as never;
      }
      e.polyline!.material = (phase === 'ok' || phase === 'overtopped' ? phaseColor(phase).withAlpha(1)
        : new PolylineDashMaterialProperty({ color: Color.fromCssColorString(themeColors().accent) })) as never;
    }
  }

  // ---- left panel: per-segment editor ----
  interface Card { root: HTMLElement; update(st: StructureState): void }
  const cards = new Map<string, Card>();
  const setVal = (i: HTMLInputElement, v: number | null) => { if (document.activeElement !== i) i.value = v === null ? '' : String(v); };

  function buildCard(seg: Segment): Card {
    const root = el('div', 'struct');
    const head = el('div', 'struct-head');
    const cb = el('input'); cb.type = 'checkbox';
    cb.addEventListener('change', () => setStructure(seg.id, { active: cb.checked }));
    const lab = el('label', 'check'); const idSpan = el('span', undefined, seg.id); idSpan.title = seg.id;
    lab.append(cb, idSpan);
    const del = el('button', 'btn small', 'Hapus');
    del.addEventListener('click', () => { removeStructure(seg.id); registry.remove(seg.id); });
    head.append(lab, createBadge(seg.status), del);
    const info = el('p', 'muted small', `${seg.kind}, ${seg.cells.length} sel penghalang (4-tetangga, lebar raster 1 sel = ${cell_m} m)${seg.drawn ? ', digambar di aplikasi' : ''}`);
    const crest = nullableNum('Tinggi puncak C₀ (m MSL)', '0.1', 'crest', (v) => setStructure(seg.id, { crest0_m: v }));
    const y0 = nullableNum('Tahun mulai', '1', 'crest', (v) => setStructure(seg.id, { start_year: v === null ? null : Math.round(v) }));
    const y1 = nullableNum('Tahun selesai e_k', '1', 'crest', (v) => setStructure(seg.id, { end_year: v === null ? null : Math.round(v) }));
    const sett = nullableNum('v_s (mm/thn)', '0.5', 'crest', (v) => setStructure(seg.id, { settlement: v === null ? 'local' : v }), 'Negatif = turun; kosong = default.');
    const dH = nullableNum('Peninggian ΔH (m)', '0.1', 'crest', (v) => setStructure(seg.id, { dH: v }), 'Opsional.');
    const tr = nullableNum('Tahun peninggian t_r', '1', 'crest', (v) => setStructure(seg.id, { t_r: v === null ? null : Math.round(v) }), 'Opsional.');
    const note = el('p', 'field-note');
    const settNote = el('p', 'muted small');
    root.append(head, info, crest.root, y0.root, y1.root, sett.root, settNote, dH.root, tr.root, note);
    return {
      root,
      update(st) {
        cb.checked = st.active;
        setVal(crest.input, st.crest0_m); setVal(y0.input, st.start_year); setVal(y1.input, st.end_year);
        setVal(sett.input, typeof st.settlement === 'number' ? st.settlement : null);
        setVal(dH.input, st.dH); setVal(tr.input, st.t_r);
        crest.input.placeholder = 'wajib diisi'; y1.input.placeholder = 'wajib diisi';
        const d = settlementDefault(seg.cells, velData);
        sett.input.placeholder = d.validCells ? `${nf(d.mPerYr * 1000, 1)} (default)` : 'default 0';
        settNote.textContent = typeof st.settlement === 'number'
          ? 'Penurunan struktur: nilai pengguna.'
          : d.validCells
            ? `Default METHODS §3: rata-rata v InSAR sepanjang ruas = ${nf(d.mPerYr * 1000, 1)} mm/thn (vel.bin, ${d.validCells} sel valid, status ${velStatus}).`
            : 'Default METHODS §3: tidak ada v valid di sel ruas, dipakai 0 mm/thn (tidak diketahui).';
        note.textContent = incompleteReason(st);
        note.hidden = note.textContent === '';
        root.classList.toggle('inactive', !(st.active && st.crest0_m !== null && st.end_year !== null));
      },
    };
  }

  function syncCards(s: AppState): void {
    const segs = registry.all().filter((x) => s.structures[x.id]);
    const want = segs.map((x) => x.id).join('|');
    if (want !== [...cards.keys()].join('|')) {
      cards.clear();
      panel.structBox.replaceChildren();
      for (const seg of segs) { const c = buildCard(seg); cards.set(seg.id, c); panel.structBox.append(c.root); }
      if (!segs.length) panel.structBox.append(el('p', 'muted', 'Belum ada ruas. Klik "Gambar ruas" atau sediakan structures.geojson.'));
    }
    for (const seg of segs) cards.get(seg.id)?.update(s.structures[seg.id]);
    panel.exportBtn.disabled = !segs.some((x) => x.drawn);
  }

  // ---- right panel: freeboard indicators (METHODS §3) ----
  function renderIndicators(s: AppState): void {
    const box = panel.indBox;
    box.replaceChildren();
    const segs = registry.all().filter((x) => s.structures[x.id]);
    if (!segs.length) { box.append(el('p', 'muted small', 'Belum ada ruas.')); return; }
    if (!tide || !slr) { box.append(el('p', 'muted small', 'Data pasut/SLR tidak lengkap.')); return; }
    const wl = wlAt(s);
    for (const seg of segs) {
      const st = s.structures[seg.id];
      const row = el('div', 'gswrow');
      const title = el('div', 'gswtitle'); title.append(el('strong', undefined, seg.id), ' ', createBadge(seg.status));
      row.append(title);
      const params = toParams(st, seg.cells, velData);
      if (!params) {
        row.append(el('div', 'muted small', incompleteReason(st)));
      } else {
        const ind = segmentIndicator(params, wl);
        const fNow = crestHeight(params, s.year);
        const dl = el('dl', 'ind');
        const add = (k: string, v: string, cls?: string) => { const dd = el('dd', cls, v); dl.append(el('dt', undefined, k), dd); };
        add(`F(${s.year})`, fNow === null ? `belum selesai (e = ${params.endYear})` : `${nf(fNow - wl(s.year))} m`,
          fNow !== null && fNow < wl(s.year) ? 'bad' : undefined);
        add('F min 2026–2100', ind.minFreeboardM === null ? '—' : `${nf(ind.minFreeboardM)} m (${ind.minFreeboardYear})`);
        add('Tahun pertama F < 0', ind.firstOvertopYear === null
          ? (ind.minFreeboardM === null ? '—' : 'tidak terlimpas s.d. 2100') : String(ind.firstOvertopYear),
          ind.firstOvertopYear === null ? undefined : 'bad');
        row.append(dl);
      }
      box.append(row);
    }
    box.append(el('p', 'muted small', 'Keterbatasan: dinding digambar di atas elipsoid (hanya visual, bukan ketinggian terhadap medan). Default penurunan jatuh ke 0 bila tidak ada v valid (ditampilkan "tidak diketahui").'));
    box.append(el('p', 'muted small', `WL(t) skenario aktif (${s.ssp}/${s.percentile}, pasut ${s.tide}). Air tenang: tanpa limpasan gelombang (v1, EurOtop).`));
  }

  // ---- draw mode ----
  let drawing = false;
  let pts: LonLat[] = [];
  let cursor: LonLat | null = null;
  let preview: Entity | null = null;
  let handler: ScreenSpaceEventHandler | null = null;
  let savedDbl: ScreenSpaceEventHandler.PositionedEventCallback | undefined;
  let lastPx: { x: number; y: number } | null = null;
  const defaultHint = 'Klik titik di globe, klik ganda untuk selesai, Esc untuk batal.';

  const pick = (pos: { x: number; y: number }): LonLat | null => {
    const c = viewer.camera.pickEllipsoid(pos as never, viewer.scene.globe.ellipsoid);
    if (!c) return null;
    const g = Cartographic.fromCartesian(c);
    return [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)];
  };
  const aoiParts = assets.aoiBoundary?.parts ?? null;
  // Inside the prototype AOI polygon when it is loaded; otherwise fall back to the bbox.
  const inAoi = (p: LonLat): boolean => (aoiParts ? pointInParts(p, aoiParts) : p[0] >= AOI.west && p[0] <= AOI.east && p[1] >= AOI.south && p[1] <= AOI.north);

  function stopDraw(): void {
    drawing = false; pts = []; cursor = null; lastPx = null; mapMode.set('draw', false);
    handler?.destroy(); handler = null;
    window.removeEventListener('keydown', onKey);
    if (preview) { viewer.entities.remove(preview); preview = null; }
    const sh = viewer.screenSpaceEventHandler;
    if (savedDbl) sh.setInputAction(savedDbl, ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    savedDbl = undefined;
    panel.drawBtn.textContent = 'Gambar ruas';
    viewer.canvas.style.cursor = '';
  }
  function finishDraw(): void {
    if (pts.length < 2) { panel.hint.textContent = 'Butuh minimal 2 titik.'; return; }
    const id = addSegment(pts);
    panel.hint.textContent = id
      ? `Ruas ${id} dibuat (status Sintetis). Isi tinggi puncak dan tahun selesai agar aktif.`
      : 'Ruas di luar grid AOI; tidak dibuat.';
    stopDraw();
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') { stopDraw(); panel.hint.textContent = 'Gambar dibatalkan.'; }
  }
  function startDraw(): void {
    drawing = true; pts = []; mapMode.set('draw', true);
    panel.drawBtn.textContent = 'Batal gambar';
    panel.hint.textContent = 'Klik titik pertama di dalam AOI. Klik ganda = selesai, Esc = batal.';
    viewer.canvas.style.cursor = 'crosshair';
    const sh = viewer.screenSpaceEventHandler;
    savedDbl = sh.getInputAction(ScreenSpaceEventType.LEFT_DOUBLE_CLICK) as ScreenSpaceEventHandler.PositionedEventCallback | undefined;
    sh.removeInputAction(ScreenSpaceEventType.LEFT_DOUBLE_CLICK); // default dbl-click would track entity/zoom
    handler = new ScreenSpaceEventHandler(viewer.canvas);
    handler.setInputAction((m: { position: { x: number; y: number } }) => {
      const px = m.position;
      if (lastPx && Math.hypot(px.x - lastPx.x, px.y - lastPx.y) < 4) return; // 2nd click of a double-click
      const p = pick(px);
      if (!p) return;
      if (!inAoi(p)) { panel.hint.textContent = OUTSIDE_AOI_MSG; panel.toast(OUTSIDE_AOI_MSG); return; }
      lastPx = { x: px.x, y: px.y };
      pts.push(p);
      panel.hint.textContent = `${pts.length} titik. Klik ganda = selesai, Esc = batal.`;
    }, ScreenSpaceEventType.LEFT_CLICK);
    handler.setInputAction((m: { endPosition: { x: number; y: number } }) => {
      cursor = pts.length ? pick(m.endPosition) : null;
    }, ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction(() => finishDraw(), ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    window.addEventListener('keydown', onKey);
    preview = viewer.entities.add({
      polyline: {
        positions: new CallbackProperty(() => {
          const all = cursor ? [...pts, cursor] : pts;
          return all.length >= 2 ? Cartesian3.fromDegreesArray(all.flatMap((c) => [c[0], c[1]])) : [];
        }, false) as never,
        width: 2, material: Color.YELLOW,
      },
    });
  }
  panel.drawBtn.addEventListener('click', () => { if (drawing) { stopDraw(); panel.hint.textContent = 'Gambar dibatalkan.'; } else startDraw(); });

  // ---- export ----
  panel.exportBtn.addEventListener('click', () => {
    const gj = toStructuresGeoJSON(registry.all(), store.get().structures, cell_m);
    const errs = validate('structures', gj);
    const blob = new Blob([JSON.stringify(gj, null, 2)], { type: 'application/geo+json' });
    const a = el('a');
    a.href = URL.createObjectURL(blob); a.download = 'structures.geojson';
    a.click();
    URL.revokeObjectURL(a.href);
    panel.hint.textContent = errs.length
      ? `Diunduh ${gj.features.length} ruas. Belum lolos skema kontrak (${errs[0]}); lengkapi tahun/tinggi di QGIS.`
      : `Diunduh ${gj.features.length} ruas (lolos skema kontrak; status Sintetis).`;
  });

  // ---- import structures.geojson (same contract as the exported file) ----
  panel.uploadInput.addEventListener('change', async () => {
    const file = panel.uploadInput.files?.[0];
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      const errs = validate('structures', obj);
      if (errs.length) { panel.hint.textContent = `Berkas ditolak, tidak sesuai kontrak structures: ${errs[0]}`; return; }
      const bad = validateStructureUpload(obj, AOI, [...Object.keys(store.get().structures), ...registry.all().map((x) => x.id)], inAoi);
      if (bad) { panel.hint.textContent = `Berkas ditolak: ${bad}`; panel.toast(`Berkas ditolak: ${bad}`); return; }
      let n = 0;
      for (const ft of obj.features) {
        const p = ft.properties;
        const coords = ft.geometry.coordinates as LonLat[];
        const cells = rasterize(coords);
        if (!cells.length) continue;
        registry.set({ id: p.id, kind: p.kind, segment: p.segment, status: p.status, coords, widthM: p.width_m, drawn: false, cells });
        addStructure(p.id, {
          active: true, crest0_m: p.crest0_m ?? null, start_year: p.start_year ?? null, end_year: p.end_year ?? null,
          settlement: p.settlement ?? 'local', dH: p.raise_m ?? null, t_r: p.raise_year ?? null,
        });
        n++;
      }
      panel.hint.textContent = n ? `${n} ruas dimuat dari ${file.name}. Status mengikuti berkas.` : 'Tidak ada ruas di dalam grid AOI; tidak ada yang dimuat.';
    } catch {
      panel.hint.textContent = 'Berkas bukan GeoJSON yang valid.';
    } finally {
      panel.uploadInput.value = '';
    }
  });
  panel.wallsToggle.addEventListener('change', () => updateWalls());

  // ---- wiring ----
  const refresh = (): void => { const s = store.get(); syncCards(s); renderIndicators(s); updateWalls(); };
  store.subscribe(refresh);
  registry.subscribe(refresh);
  refresh();
  panel.hint.textContent = defaultHint;
  // Test/demo hook: add a segment from coordinates (no parameter values are set).
  (window as any).__gsw = { addSegment, registry, inAoi };
  return { refreshTheme: updateWalls };
}
