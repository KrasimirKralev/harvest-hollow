// "New in version 2" (lane first): one sheet for a farmer who knew the farm before it, four pictures with a line each and
// a "Show me": the swipe, the Machine Shed, Winter Lights, golden soil. It opens from the chip the rules' drip sends once
// (ui/levelup.js, features `new_2_0`) and from the strip in the Farm book until it was seen; it never opens by itself.
// The code loads with the first opening.
//
//   v2Panel(S) -> the panel's spec { mount(body, ctx) }       v2Tiles(S) -> [{ id, icons, show: fn | null }]   (tests)
//   nextRipe(state, now) -> when the next crop is ripe (now or earlier: some are), or null: no crop at all (pure)
//   inMinutes(ms) -> "36m": a wait in whole minutes, the seconds only in the last one
import { h, icon, fmt, fmtDuration } from './dom.js';
import { midPlot } from './tutorial.js';
import { eventOpen } from '../../../shared/rules/event-view.js';
import { soilTotals } from '../game/soil-brush.js';
import { t } from '../i18n/index.js';

export function nextRipe(state, now) {
  let at = Infinity;
  for (const o of Object.values(state.farm.objects)) if (o.def === 'plot' && o.crop && o.crop.giant === undefined) at = Math.min(at, Math.max(now, o.crop.readyAt));
  return Number.isFinite(at) ? at : null;
}
export const inMinutes = (ms) => fmtDuration(ms > 60_000 ? Math.ceil(ms / 60_000) * 60_000 : ms, { cut: 'ms<10' });

/** The four things, each with its way there; Winter Lights only while it runs. `show` null: that place is not here (yet). */
export function v2Tiles(S) {
  const { ui, view, controller, store } = S;
  const panel = (name, args) => (ui.panels.has(name) ? () => ui.panels.open(name, args) : null);
  const st = store.state;
  const now = store.now();
  const ripe = nextRipe(st, now);
  // the crop that is ripe, or will be first; on a bare field any plot of its middle (QA r2 S-3)
  const field = st.farm.objects[midPlot(st, (o) => o.crop && o.crop.giant === undefined && o.crop.readyAt <= ripe) ?? midPlot(st)];
  return [
    { id: 'swipe', icons: ['wheat', 'hand'], show: field ? () => {
      controller.setTool?.('hand');
      view.focus(field.x, field.z);
      ui.toast(ripe === null ? t('first.v2.swipe.bare') : ripe > now ? t('first.v2.swipe.soon', { d: inMinutes(ripe - now) }) : t('first.v2.swipe.tip'), { ms: 6000 });
    } : null },
    { id: 'shed', icons: ['machine_tractor'], show: panel('shed') },
    ...(eventOpen(st, now) ? [{ id: 'winter', icons: ['snowflake'], show: panel('event') }] : []),
    { id: 'soil', icons: ['golden_soil'], show: panel('shed', { machine: 'soil' }) },
  ];
}

export function v2Panel(S) {
  return {
    mount(body, ctx) {
      const tiles = v2Tiles(S);
      const coins = fmt(soilTotals(S.store.state).next?.coins ?? 0);
      const tile = (x) => h('section.v2n-tile', { dataset: { v2: x.id } },
        h('div.v2n-pic', { 'aria-hidden': 'true' }, ...x.icons.map((id) => icon(id, { size: 72, alt: '' }))),
        h('h3', t(`first.v2.${x.id}.title`)),
        h('p', t(x.id === 'soil' && coins === '0' ? 'first.v2.soil.all' : `first.v2.${x.id}.text`, { coins })),
        x.show ? h('button.btn.btn--sky.btn--small', { type: 'button', 'aria-label': `${t('moments.showMe')}: ${t(`first.v2.${x.id}.title`)}`,
          on: { click: () => { if (S.news) S.news.v2look = { id: x.id, of: tiles.length }; ctx.close(); x.show(); } } }, t('moments.showMe')) : null);
      body.append(h('div.recap.v2n', h('div.v2n-grid', ...tiles.map(tile)),
        h('div.acts.recap-foot', h('button.btn', { type: 'button', on: { click: () => ctx.close() } }, t('moments.gotIt')))));
      return {};
    },
  };
}
