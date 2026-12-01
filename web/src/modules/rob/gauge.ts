// Papan duga (gauge overlay): year, WL(t), wet area and the p17-p83 range for the year on the timeline.
import type { Assets } from '../../core/loader';
import { store } from '../../state';
import type { GaugeValues, Layout } from '../../ui/layout';
import { analysis } from '../analysis';
import { registry } from '../gsw/registry';
import { anyOvertopped, computeAnswer } from '../summary/answer';
import { composeWL, type SlrJson } from './logic';
import { mapResults } from './results';

export function initGauge(layout: Layout, assets: Assets): void {
  const tide = assets.tide as { levels_m: Record<string, number> } | undefined;
  const slr = assets.slr as SlrJson | undefined;
  const vel = assets.grids.vel?.data as Int16Array | undefined;
  if (!tide || !slr || !vel) return;
  let rangeSeq = 0;
  let rangeTimer: number | undefined;
  let range: GaugeValues['range'] = null;
  let rangeFor = '';

  const rangeKey = (): string => { const s = store.get(); return [s.year, s.ssp, s.subsidence, s.t_p, s.tau, s.t_s, s.tide, s.eta, s.td, s.connectivity, registry.all().length, JSON.stringify(s.structures)].join('|'); };
  function paint(): void {
    const s = store.get();
    const mr = mapResults.get();
    const wl = composeWL(tide!.levels_m, slr!, s, s.percentile, s.year);
    const over = anyOvertopped(registry.all(), s.structures, vel!, s.year, wl);
    layout.gauge.set({
      year: s.year, wlM: wl, tideM: tide!.levels_m[s.tide] ?? null,
      areaHa: mr && mr.year === s.year ? mr.wetAreaHa : null,
      range: rangeFor === rangeKey() ? range : 'busy', overtopped: over,
    });
  }
  function queueRange(): void {
    window.clearTimeout(rangeTimer);
    rangeTimer = window.setTimeout(async () => {
      const key = rangeKey();
      const my = ++rangeSeq;
      const r = await analysis.range(store.get().year);
      if (my !== rangeSeq) return;
      range = r ? { p17: r.p17, p83: r.p83 } : null;
      rangeFor = key;
      paint();
    }, 220);
  }
  function overtopYear(): void {
    const s = store.get();
    const ans = computeAnswer(registry.all(), s.structures, vel!, (pct) => (t) => composeWL(tide!.levels_m, slr!, s, pct, t), s.percentile);
    layout.timeline.setOvertopYear(ans.activeCount ? ans.firstYear : null);
  }
  const onState = (): void => { paint(); queueRange(); overtopYear(); };
  store.subscribe(onState);
  registry.subscribe(onState);
  mapResults.subscribe(paint);
  onState();
}
