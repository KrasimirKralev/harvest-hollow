// "New in version 2" (lane first): one sheet for a farmer who knew the farm before it, four pictures with a line each and
// a "Show me": the swipe, the Machine Shed, Winter Lights, golden soil. It opens from the chip the rules' drip sends once
// (ui/levelup.js, features `new_2_0`) and from the strip in the Farm book until it was seen; it never opens by itself.
// The code loads with the first opening.
//
//   v2Panel(S) -> the panel's spec { mount(body, ctx) }       v2Tiles(S) -> [{ id, icons, show: fn | null }]   (tests)
//
// And the farm guide (2.1): the same kind of page for everybody, always in the Farm book: how the farm works, one picture
// and one line a thing; what a later level opens is there too, with its level instead of a button.
//   guidePanel(S) -> the panel's spec          guideTiles(S) -> [{ id, icons, title, text, at: level, show: fn | null }]
//   nextRipe(state, now) -> when the next crop is ripe (now or earlier: some are), or null: no crop at all (pure)
//   inMinutes(ms) -> "36m": a wait in whole minutes, the seconds only in the last one
import { h, icon, fmt, fmtDuration, svgIcon } from './dom.js';
import { midPlot } from './tutorial.js';
import { eventOpen } from '../../../shared/rules/event-view.js';
import { MACHINES, WAGON, GROWTH, FESTIVAL_RULES, ORDERS, defOf, levelFromXp } from '../../../shared/content/index.js';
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
    { id: 'shed', icons: ['machine_tractor'], at: MACHINES[0].tiers[0].lvl, show: panel('shed') },
    ...(eventOpen(st, now) ? [{ id: 'winter', icons: ['snowflake'], at: FESTIVAL_RULES.unlock, show: panel('event') }] : []),
    { id: 'soil', icons: ['golden_soil'], at: GROWTH.soil.tiers[0].unlock, show: panel('shed', { machine: 'soil' }) },
  ];
}

/** The farm guide's things, what is open first; one that a level opens comes after them, the nearest level first. */
export function guideTiles(S) {
  const { ui, view, store } = S;
  const st = store.state;
  const objects = Object.values(st.farm.objects);
  const L = levelFromXp(st.farm.xp);
  const go = (o) => (o ? () => view.focus(o.x, o.z) : null);
  const home = objects.find((o) => defOf(o.def)?.kind === 'home');
  const works = objects.find((o) => defOf(o.def)?.kind === 'building');
  const panel = (name) => (ui.panels.has(name) ? () => ui.panels.open(name) : null);
  const all = [
    ...v2Tiles(S),
    { id: 'orders', icons: ['order_board'], at: ORDERS.unlock, show: panel('orders') },
    { id: 'animals', icons: ['chicken'], at: defOf('coop')?.unlock ?? 1, show: go(home) },
    { id: 'make', icons: ['bread'], at: 1, show: works && ui.panels.has('building') ? () => ui.panels.open('building', { id: works.id }) : null },
    { id: 'bring', icons: ['basket'], at: 1, show: null },
    { id: 'wagon', icons: ['wagon_merchant'], at: WAGON.unlock, show: panel('wagon') },
  ];
  const place = ['swipe', 'orders', 'animals', 'make', 'winter', 'bring', 'shed', 'soil', 'wagon'];
  return all.sort((a, b) => place.indexOf(a.id) - place.indexOf(b.id)).map((x) => ({ at: 1, ...x }))
    .sort((a, b) => Math.max(a.at, L) - Math.max(b.at, L));
}

/** One card: the picture, the line, and its button, or the level it waits for. `onShow` runs as its button is pressed. */
function tileOf(S, x, words, onShow) {
  const locked = (x.at ?? 1) > levelFromXp(S.store.state.farm.xp);
  return h(`section.v2n-tile${locked ? '.is-later' : ''}`, { dataset: { v2: x.id } },
    h('div.v2n-pic', { 'aria-hidden': 'true' }, ...x.icons.map((id) => icon(id, { size: 72, alt: '' }))),
    h('h3', words.title),
    h('p', words.text),
    locked ? h('span.v2n-later', svgIcon('lock', 16), t('first.v2.from', { n: x.at }))
      : x.show ? h('button.btn.btn--sky.btn--small', { type: 'button', 'aria-label': `${t('moments.showMe')}: ${words.title}`,
        on: { click: () => { onShow(); x.show(); } } }, t('moments.showMe')) : null);
}
const wordsOf = (S, id) => {
  const coins = fmt(soilTotals(S.store.state).next?.coins ?? 0);
  const own = ['swipe', 'shed', 'winter', 'soil'].includes(id) ? 'first.v2' : 'first.guide';
  return { title: t(`${own}.${id}.title`), text: t(id === 'soil' && coins === '0' ? 'first.v2.soil.all' : `${own}.${id}.text`, { coins }) };
};

/** One row of the guide: the picture, the thing in a line; the whole row goes there. A later level's row says its level. */
function rowOf(S, x, words, close) {
  const locked = x.at > levelFromXp(S.store.state.farm.xp);
  const go = !locked && x.show ? () => { close(); x.show(); } : null;
  return h(go ? 'button.guide-row' : `div.guide-row${locked ? '.is-later' : ''}`, { dataset: { guide: x.id }, ...(go ? { type: 'button', on: { click: go } } : {}) },
    h('span.guide-pic', { 'aria-hidden': 'true' }, icon(x.icons[0], { size: 48, alt: '' })),
    h('span.guide-txt', h('b', words.title), h('span', words.text)),
    locked ? h('span.guide-lvl', svgIcon('lock', 16), t('first.v2.from', { n: x.at })) : go ? h('span.guide-go', { 'aria-hidden': 'true' }, '›') : null);
}

export function guidePanel(S) {
  return {
    mount(body, ctx) {
      // her arrow was hidden or ended, and she has something left to teach: one tap brings it back
      const again = S.tutorial && !S.tutorial.active() && S.tutorial.canTeach?.();
      body.append(h('div.recap.v2n', h('div.guide-list', ...guideTiles(S).map((x) => rowOf(S, x, wordsOf(S, x.id), () => ctx.close()))),
        h('div.acts.recap-foot',
          again ? h('button.btn.btn--paper', { type: 'button', dataset: { guide: 'again' }, on: { click: () => { ctx.close(); S.tutorial.restart(); } } }, t('settings.farm.guideAgain')) : null,
          h('button.btn', { type: 'button', on: { click: () => ctx.close() } }, t('moments.gotIt')))));
      return {};
    },
  };
}

export function v2Panel(S) {
  return {
    mount(body, ctx) {
      const tiles = v2Tiles(S);
      const tile = (x) => tileOf(S, x, wordsOf(S, x.id), () => { if (S.news) S.news.v2look = { id: x.id, of: tiles.length }; ctx.close(); });
      body.append(h('div.recap.v2n', h('div.v2n-grid', ...tiles.map(tile)),
        h('div.acts.recap-foot', h('button.btn', { type: 'button', on: { click: () => ctx.close() } }, t('moments.gotIt')))));
      return {};
    },
  };
}
