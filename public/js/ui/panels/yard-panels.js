// The panels of the yard (version 2, yard lane), loaded on the first open (or when the farm is idle) by panels/yard.js:
//
//   eventPanel   Winter Lights: the farm's snowflakes, the eight prizes as pictures, the ball of snow I can roll today,
//                who gathered what, the days left. A taken prize is a present: the box wiggles, bursts, and the thing
//                stands there with "Place it now".            args { claim: n }: take step n at once (the Today card)
//   wagonPanel   the merchant's wagon: today's deal large, the two days before it below, one of each a farmer
//   todayPanel   the day's little things on one card: gift, tasks, snowflakes, the wagon's deal
//
// The rules decide (GDD §7.2): each button asks them first, and every price stands on its button. Drawn from the kit and
// the paper skin; the one dark thing is the painted winter sky. Only transform and opacity move, and nothing moves for a
// player who asked for stillness.
import { WAGON, FESTIVAL_RULES, itemOf, defOf } from '../../../../shared/content/index.js';
import { eventView, festivalOf } from '../../../../shared/rules/event-view.js';
import { wagonDeals } from '../../../../shared/rules/wagon-view.js';
import { h, icon, svgIcon, fmt, playerMark, createKit, fill, price, empty } from './kit.js';
import { s as sv } from './art.js';
import { startPlacement } from './placement.js';
import { todayView } from './yard-model.js';
import { prizeText, dealText } from '../feed.js';
import { winterNow } from '../../game/yard.js';
import { t, tn, name as cname, ctext, fmtDate } from '../../i18n/index.js';

const still = () => document.body.classList.contains('motion-reduced')
  || (!document.body.classList.contains('motion-set') && Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches));
const cap = (x) => (x ? x[0].toLocaleUpperCase() + x.slice(1) : x);
const byPid = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);
const label = (key, node) => h('span.yd-btn-in', h('span', t(key)), node);

/** The picture of a prize or a deal's thing: { icon, n }. */
const prizePic = (g) => (g?.decor ? { icon: g.decor, n: g.n ?? 1 } : g?.hat ? { icon: g.hat, n: 1 } : { icon: 'acorns', n: g?.acorns ?? 1 });
const prizeName = (g) => (g?.decor ? cname(g.decor) : g?.hat ? t('v2-yard.prize.hat') : cap(prizeText(g)));

/** The snowman as far as he has come. */
const snowPic = (n) => `snowman_${Math.max(1, Math.min(3, n))}`;

// ---- the winter sky -------------------------------------------------------------------------------------------------

const BULBS = ['#FFC83D', '#E8554A', '#4AA8E8', '#5DBB3F', '#FF9BB0'];

/** A painted winter evening: a sky, hills of snow, a string of lights and a little snow in the air. */
function sky(...kids) {
  const svg = sv('svg', { viewBox: '0 0 400 160', preserveAspectRatio: 'xMidYMax slice', class: 'yd-sky-art', 'aria-hidden': 'true' }); // i18n-ok: an SVG keyword
  svg.append(
    sv('path', { d: 'M0 122 Q70 88 150 112 T300 104 T400 116 V160 H0 z', fill: '#6F86B8' }),
    sv('path', { d: 'M34 113 l9 -24 l9 24 z M54 110 l11 -30 l11 30 z M330 106 l10 -27 l10 27 z M352 109 l8 -21 l8 21 z', fill: '#33507C' }),
    sv('path', { d: 'M0 136 Q90 108 200 130 T400 126 V160 H0 z', fill: '#94A9D6' }),
    sv('path', { d: 'M0 148 Q120 130 240 146 T400 142 V160 H0 z', fill: '#C3D3EE' }));
  // two swags of the string, a bulb each 27 units
  const swag = (x0) => { for (let i = 0; i <= 7; i++) {
    const k = i / 7; const x = x0 + k * 200; const y = 7 + 22 * 4 * k * (1 - k);
    if (i < 7) { const k2 = (i + 1) / 7; svg.append(sv('path', { d: `M${x} ${y} L${x0 + k2 * 200} ${7 + 88 * k2 * (1 - k2)}`, stroke: '#20304F', 'stroke-width': 1.6 })); }
    const c = BULBS[(i + (x0 ? 2 : 0)) % BULBS.length];
    svg.append(sv('circle', { cx: x, cy: y + 5, r: 8, fill: c, opacity: 0.22 }), sv('circle', { cx: x, cy: y + 5, r: 3.6, fill: c }));
  } };
  swag(0); swag(200);
  const snow = h('span.yd-snowfall', { 'aria-hidden': 'true' }, ...Array.from({ length: 12 }, (_, i) =>
    h('i', { style: { '--x': `${(i * 37 + 9) % 100}%`, '--d': `${(i * 7) % 9}s`, '--s': String(0.6 + ((i * 5) % 7) / 8) } })));
  return h('div.yd-sky', svg, snow, ...kids);
}

// ---- a present ------------------------------------------------------------------------------------------------------

/**
 * The moment of a taken prize, over the panel's body: a wrapped box shakes, bursts into snowflakes, and the thing rises
 * out of it. `acts` = the buttons under it; the first takes the focus. A tap anywhere skips to the end. It fills the part
 * of the sheet in sight and holds the sheet still until it goes. -> { close() }
 */
function present(host, { pic, n, title, sub, acts, ui }) {
  for (const old of host.querySelectorAll('.yd-present')) old.remove();
  const box = icon('gift_box', { size: 132, cls: 'yd-pr-box' });
  const thing = icon(pic, { size: 148, cls: 'yd-pr-thing' });
  const words = h('div.yd-pr-words', h('b', n > 1 ? `${title}\u00A0×${fmt(n)}` : title), h('span', sub));
  const row = h('div.yd-pr-acts', ...acts);
  const rays = h('span.yd-pr-rays', { 'aria-hidden': 'true' });
  const stage = h('div.yd-pr-stage', rays, thing, box);
  const el = h('div.yd-present', { role: 'status' }, stage, words, row);
  const roll = host.closest('.hh-panel-scroll');
  const close = () => { el.remove(); if (roll) roll.style.overflow = ''; ui?.holdMoments?.(false, 'present'); };
  // the stage is the present's: a level-up star stood on it and hid its name (QA r3 T3-3)
  ui?.holdMoments?.(true, 'present');
  if (roll) {
    roll.scrollTop = 0;
    roll.style.overflow = 'hidden';
    const seen = roll.getBoundingClientRect().bottom - host.getBoundingClientRect().top;
    if (seen > 200) el.style.height = `${Math.round(seen)}px`;
  }
  host.append(el);
  const focus = () => row.querySelector('button')?.focus({ preventScroll: true });
  if (still() || typeof box.animate !== 'function') { box.remove(); focus(); return { close }; }
  const runs = [];
  const go = (node, frames, o) => { const a = node.animate(frames, { fill: 'both', ...o }); runs.push(a); return a; };
  const T = 520;                                   // the box shakes this long, then it bursts
  go(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
  go(box, [{ transform: 'translateY(26px) scale(.7)' }, { transform: 'translateY(0) scale(1.04)', offset: 0.32 },
    { transform: 'rotate(-7deg)', offset: 0.5 }, { transform: 'rotate(7deg)', offset: 0.64 }, { transform: 'rotate(-6deg)', offset: 0.78 },
    { transform: 'scale(1.1, .86) translateY(8px)', offset: 0.92 }, { transform: 'scale(1.3)', opacity: 1 }], { duration: T, easing: 'ease-out' });
  go(box, [{ opacity: 1 }, { opacity: 0 }], { duration: 110, delay: T });
  go(thing, [{ transform: 'translateY(34px) scale(.2)', opacity: 0 }, { transform: 'translateY(-10px) scale(1.14)', opacity: 1, offset: 0.55 },
    { transform: 'none', opacity: 1 }], { duration: 460, delay: T, easing: 'cubic-bezier(.22, 1, .36, 1)' });
  go(rays, [{ opacity: 0, transform: 'scale(.4)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 420, delay: T });
  go(words, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: T + 180 });
  const last = go(row, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: T + 280 });
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + (i % 2) * 0.2; const r = 92 + (i % 3) * 34;
    const f = icon('snowflake', { size: 18 + (i % 3) * 7, cls: 'yd-pr-flake' });
    stage.append(f);
    go(f, [{ transform: 'translate(0, 0) scale(.2)', opacity: 0 }, { opacity: 1, offset: 0.12 },
      { transform: `translate(${Math.cos(a) * r}px, ${Math.sin(a) * r * 0.8}px) scale(1) rotate(${i % 2 ? 90 : -90}deg)`, opacity: 1, offset: 0.7 },
      { transform: `translate(${Math.cos(a) * r * 1.1}px, ${Math.sin(a) * r * 0.8 + 34}px) scale(.8) rotate(${i % 2 ? 140 : -140}deg)`, opacity: 0 }],
    { duration: 1300, delay: T, easing: 'cubic-bezier(.16, .8, .4, 1)' }).onfinish = () => f.remove();
  }
  el.addEventListener('pointerdown', (e) => { if (!e.target.closest('button')) for (const a of runs) a.finish(); });
  last.onfinish = focus;
  return { close };
}

// ---- Winter Lights --------------------------------------------------------------------------------------------------

export const eventPanel = {
  mount(body, ctx) {
    const kit = createKit(ctx);
    body.classList.add('yd-body');
    let pick = null;                               // the prize looked at; null = the one that matters now
    let shown = null;                              // the present on show; it holds the sheet still until it goes
    const view = () => eventView(ctx.store.state, ctx.now());
    const main = h('div.yd-main');
    body.append(main);
    const sig = () => { const e = view(); return [pick, e && [e.open, e.unlocked, e.n, e.today, e.daysLeft, e.steps.map((s) => s.got), e.snow]]; };
    const update = kit.memo(main, sig, render);
    ctx.every(60_000, () => update());

    /** Hand the prize over, and show it as the present it is. The panel's rules check said yes a moment ago. */
    function take(s) {
      const r = ctx.act('eventPrize', { n: s.n });
      if (r && r.ok === false) return;
      pick = s.n;
      const g = s.give;
      const { icon: pic, n } = prizePic(g);
      const close = h('button.btn.btn--paper', { type: 'button', on: { click: () => { shown.close(); pick = null; update(true); focusNext(); } } }, h('span', t('v2-yard.pr.later')));
      const lead = g.decor ? h('button.btn', { type: 'button', on: { click: () => startPlacement(ctx, g.decor) } }, h('span', t('v2-yard.pr.place')))
        : g.hat && ctx.ui.panels.has('avatar') ? h('button.btn', { type: 'button', 'data-sfx': 'own', on: { click: () => { ctx.close(); ctx.ui.panels.open('avatar', { wear: g.hat }); } } }, h('span', t('v2-yard.pr.wear'))) : null;
      if (!lead) close.firstChild.textContent = t('v2-yard.pr.thanks');
      shown = present(body, { ui: ctx.ui, pic, n: g.acorns ? 1 : n, title: prizeName(g), acts: [lead, close].filter(Boolean),
        sub: t(g.decor ? 'v2-yard.pr.inTray' : g.hat ? 'v2-yard.pr.hat' : 'v2-yard.pr.acorns') });
    }
    const focusNext = () => main.querySelector('.yd-prize[aria-pressed="true"]')?.focus({ preventScroll: true });

    function render() {
      const st = ctx.store.state;
      const now = ctx.now();
      const e = view();
      if (!e) { fill(main, empty(t('v2-yard.event.none'))); return; }
      const f = festivalOf(e.id);
      const w = winterNow(st, now);
      const until = fmtDate(Date.UTC(2001, f.last[0] - 1, f.last[1], 12), { day: 'numeric', month: 'long', timeZone: 'UTC' });
      const left = e.open ? e.daysLeft : w?.daysLeft ?? 0;
      const days = left > 1 ? tn('v2-yard.event.days', left) : left === 1 ? t('v2-yard.event.lastDay') : null;
      const starts = fmtDate(Date.UTC(2001, f.start[0] - 1, f.start[1], 12), { day: 'numeric', month: 'long', timeZone: 'UTC' });
      const hero = sky(
        h('div.yd-hero-text',
          e.open && e.n ? h('p.yd-count', icon('snowflake', { size: 40 }), h('b', fmt(e.n))) : null,
          h('p.yd-hero-line', e.open ? (e.n ? tn('v2-yard.event.gathered', e.n) : t('v2-yard.event.first')) : w ? t('v2-yard.event.opensAt', { n: FESTIVAL_RULES.unlock }) : t('v2-yard.event.back', { date: starts })),
          w ? h('p.yd-hero-days', h('span', t('v2-yard.event.until', { date: until })), days ? h('span', days) : null) : null),
        icon(snowPic(e.open ? e.snow.n : 3), { size: 116, cls: 'yd-hero-man' }));
      const lowest = e.steps.find((s) => s.claimable) ?? e.steps.find((s) => !s.reached) ?? e.steps[e.steps.length - 1];
      const at = e.steps.find((s) => s.n === pick) ?? lowest;
      fill(main, hero, focusCard(e, at), ladder(e, at), e.open ? snowCard(st, e) : null, e.open ? todayCard(st, e) : null);
      kit.refresh();
    }

    /** The prize looked at: what it is, how far it is, and the one button when it is ours to take. */
    function focusCard(e, s) {
      const { icon: pic, n } = prizePic(s.give);
      const status = s.got ? h('span.yd-ok', svgIcon('check', 20), t('v2-yard.event.taken'))
        : s.claimable ? kit.button({ label: t('v2-yard.event.take'), glyph: 'star', cls: 'btn--sun', key: 'ev:take', type: 'eventPrize', args: { n: s.n }, data: { prize: String(s.n) }, onClick: () => take(s) })
          : null;
      const of = Math.min(e.n, s.at);
      return h('section.pn-box.yd-focus', { dataset: { step: String(s.n) } },
        h('span.yd-focus-pic', icon(pic, { size: 84 }), n > 1 ? h('i.yd-x', `×${fmt(n)}`) : null),
        h('div.yd-focus-text', h('b', prizeName(s.give)),
          s.reached ? h('small', t('v2-yard.event.reached', { n: s.at }))
            : [h('span.yd-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(s.at), 'aria-valuenow': String(of), 'aria-label': t('v2-yard.event.of', { n: of, of: s.at }), style: { '--p': String(of / s.at) } }),
              h('small', e.open ? tn('v2-yard.event.toGo', s.at - of) : t('v2-yard.event.of', { n: of, of: s.at }))],
          status));
    }

    function ladder(e, at) {
      return h('section.yd-ladder', { 'aria-label': t('v2-yard.event.prizes') }, h('div.yd-prizes', ...e.steps.map((s) => {
        const { icon: pic, n } = prizePic(s.give);
        const state = s.got ? 'got' : s.claimable ? 'ready' : 'later';
        return h(`button.yd-prize.s-${state}`, { type: 'button', 'aria-pressed': String(s.n === at.n), dataset: { key: `prize:${s.n}`, step: String(s.n) },
          'aria-label': t('v2-yard.event.prizeAria', { prize: prizeName(s.give), at: s.at, state: t(`v2-yard.event.s.${state}`) }),
          on: { click: () => { pick = s.n; update(true); } } },
        icon(pic, { size: 52 }), n > 1 ? h('i.yd-x', `×${fmt(n)}`) : null,
        s.got ? h('span.yd-stamp', svgIcon('check', 18)) : null,
        h('span.yd-at', icon('snowflake', { size: 16 }), fmt(s.at)));
      })));
    }

    /** Our snowman at the road: one ball a day from each farmer, three make him. */
    function snowCard(st, e) {
      const s = e.snow;
      const line = s.done ? t('v2-yard.snow.done') : s.n ? t('v2-yard.snow.part', { n: s.n, of: s.parts }) : t('v2-yard.snow.none');
      const show = () => { ctx.ui.panels.closeAll(); ctx.view?.yard?.show?.('snowman'); };
      const mine = s.can[ctx.store.pid];
      return h('section.pn-box.yd-row', { dataset: { card: 'snow' } }, icon(snowPic(s.n), { size: 64 }),
        h('div.yd-row-text', h('b', t('v2-yard.snow.title')), h('small', line),
          h('span.yd-balls', ...Array.from({ length: s.parts }, (_, i) => (s.by[i] && st.players[s.by[i]]
            ? h('span.yd-ball.on', { title: st.players[s.by[i]].name }, playerMark(s.by[i], st.players[s.by[i]])) : h('span.yd-ball'))))),
        s.done || !mine
          ? h('div.yd-row-act', s.done ? null : h('small', t('v2-yard.snow.tomorrow')), h('button.btn.btn--sky.btn--small', { type: 'button', on: { click: show } }, h('span', t('v2-yard.see'))))
          : h('div.yd-row-act', kit.button({ label: t('v2-yard.snow.roll'), cls: 'btn--small', key: 'ev:snow', type: 'eventSnow', args: {}, data: { snow: 'roll' }, after: () => bump('.yd-hero-man') })));
    }

    /** Who gathered what today, and where snowflakes come from. */
    function todayCard(st, e) {
      return h('section.pn-box.yd-today-flakes', h('h3.pn-h', h('span', t('v2-yard.event.today'))),
        ...Object.entries(e.today).sort(byPid).map(([p, n]) => (st.players[p] ? h('div.yd-who',
          playerMark(p, st.players[p]), h('span.yd-who-name', st.players[p].name),
          h('span.yd-bar', { style: { '--p': String(n / e.perDay), '--who': st.players[p].color } }), h('span.yd-who-n', `${fmt(n)} / ${fmt(e.perDay)}`)) : null)),
        h('p.pn-hint', e.done ? t('v2-yard.event.allDone') : (e.left[ctx.store.pid] ?? 0) <= 0 ? t('v2-yard.event.full') : t('v2-yard.event.how')));
    }

    function bump(sel) {
      if (still()) return;
      main.querySelector(sel)?.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.12, .9)' }, { transform: 'scale(.95, 1.08)' }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
    }

    update(true);
    const claim = ctx.args?.claim;
    if (claim) { const s = view()?.steps.find((x) => x.n === claim && x.claimable); if (s) take(s); }
    return { update: () => update(), destroy: () => shown?.close() };
  },
};

// ---- the merchant's wagon -------------------------------------------------------------------------------------------

/** What a deal is, as a picture: the thing itself, two goods side by side, or the coat as a dappled hide. */
function dealPic(give, size) {
  if (give.goldenSeeds) return h('span.yd-deal-pic', icon('golden_seeds', { size }), h('i.yd-x', `×${fmt(give.goldenSeeds)}`));
  if (give.decor) return h('span.yd-deal-pic', icon(give.decor, { size }));
  if (give.coat) {
    const c = WAGON.coats.find((x) => x.id === give.coat) ?? WAGON.coats[0];
    return h('span.yd-deal-pic', sv('svg', { viewBox: '0 0 64 64', width: size, height: size, 'aria-hidden': 'true' },
      sv('path', { d: 'M14 10 Q22 15 32 12 Q42 15 50 10 Q58 12 55 22 Q51 30 55 42 Q59 54 49 55 Q42 49 32 52 Q22 49 15 55 Q5 54 9 42 Q13 30 9 22 Q6 12 14 10 z', fill: c.hue, stroke: '#3E2612', 'stroke-width': 2.4, 'stroke-linejoin': 'round' }),
      sv('path', { d: 'M20 21 q7 -4 9 3 q0 7 -7 6 q-6 -2 -2 -9 z M38 26 q8 -2 8 5 q-3 7 -9 3 q-3 -5 1 -8 z M25 38 q6 -3 8 2 q-1 6 -7 5 q-4 -3 -1 -7 z', fill: c.spot })));
  }
  const items = Object.entries(give.items ?? {});
  return h('span.yd-deal-pic.two', ...items.map(([id, n]) => h('span', icon(id, { size: Math.round(size * 0.62) }), h('i.yd-x', `×${fmt(n)}`))));
}
const dealNote = (give) => {
  if (give.goldenSeeds) return t('v2-yard.wagon.n.seeds');
  if (give.coat) return t('v2-yard.wagon.n.coat');
  if (give.decor) { const d = defOf(give.decor); return ctext('decor', give.decor, 'desc', d?.text ?? '') || t('v2-yard.wagon.n.decor'); }
  return t('v2-yard.wagon.n.goods');
};

/** The buy button of a deal, its price on it; the thing bought is one tap from its place. */
function buyButton(kit, ctx, d, cls = '') {
  return kit.button({ from: true, label: label('v2-yard.wagon.buy', price({ coins: d.coins })), cls, key: `wg:${d.day}`, type: 'wagonBuy', args: { day: d.day },
    data: { deal: String(d.day) }, hint: { coins: Math.max(0, d.coins - (ctx.store.state.farm.wallet.coins ?? 0)) } });
}
const whoHas = (st, d, me) => Object.entries(d.got).filter(([p, on]) => on && p !== me && st.players[p]).map(([p]) => h('span.yd-has', playerMark(p, st.players[p]), t('v2-yard.wagon.has', { name: st.players[p].name })));

export const wagonPanel = {
  mount(body, ctx) {
    const kit = createKit(ctx);
    body.classList.add('yd-body');
    const deals = () => wagonDeals(ctx.store.state, ctx.now());
    const update = kit.memo(body, () => [deals(), Math.floor(ctx.store.state.farm.wallet.coins / 1000)], render);
    ctx.every(60_000, () => update());
    const first = deals()[0];
    if (first) ctx.view?.yard?.seenWagon?.(first.day);
    function render() {
      const st = ctx.store.state;
      const list = deals();
      const me = ctx.store.pid;
      const hero = h('div.yd-wagon', h('p', t(list.length ? 'v2-yard.wagon.hello' : 'v2-yard.wagon.locked', { n: WAGON.unlock })), icon('wagon_merchant', { size: 118 }));
      const card = (d, i) => h(`section.pn-box.yd-deal${i ? '' : '.yd-deal--today'}${d.got[me] ? '.got' : ''}`, { dataset: { deal: String(d.day) } },
        dealPic(d.give, i ? 60 : 92),
        h('div.yd-deal-text', h('small.yd-when', t(['v2-yard.wagon.today', 'v2-yard.wagon.yesterday', 'v2-yard.wagon.before'][i] ?? 'v2-yard.wagon.before')),
          h('b', cap(dealText(d.give))), h('span.yd-note', dealNote(d.give)), ...whoHas(st, d, me)),
        d.got[me] ? h('span.yd-ok', svgIcon('check', 20), t('v2-yard.wagon.mine')) : buyButton(kit, ctx, d, i ? 'btn--small' : ''));
      fill(body, hero, ...list.map(card), list.length ? h('p.pn-hint.yd-foot', t('v2-yard.wagon.rule', { n: WAGON.days })) : null);
      kit.refresh();
    }
    update(true);
    return { update: () => update() };
  },
};

// ---- today ----------------------------------------------------------------------------------------------------------

/** Today's gift in words: "21,000 coins and 2 Compost". */
function giftWords(r) {
  if (!r) return t('goals.j.gift.aGift');
  const parts = [];
  if (r.coins) parts.push(t('goals.j.gift.coins', { n: r.coins }));
  if (r.acorns) parts.push(t('goals.j.gift.acorns', { n: r.acorns }));
  for (const [id, n] of Object.entries(r.items ?? {})) parts.push(itemOf(id) ? cap(dealText({ items: { [id]: n } })) : `${n} ${id}`);
  if (r.decor) parts.push(t('goals.j.gift.decor'));
  return parts.join(' + ') || t('goals.j.gift.aGift');
}

export const todayPanel = {
  mount(body, ctx) {
    const kit = createKit(ctx);
    body.classList.add('yd-body');
    const view = () => todayView(ctx.store.state, ctx.store.pid, ctx.now());
    const update = kit.memo(body, () => [view(), Math.floor(ctx.store.state.farm.wallet.coins / 1000)], render);
    ctx.every(60_000, () => update());
    const go = (name, args) => { if (ctx.ui.panels.has(name)) ctx.ui.panels.open(name, args); };

    /** One line of the day. The first thing that waits gets the honey button; the rest stay quiet. */
    function row(id, pic, title, line, act, { done = false, bar = null, door = null } = {}) {
      return h(`section.pn-box.yd-row${done ? '.done' : ''}`, { dataset: { today: id } }, typeof pic === 'string' ? icon(pic, { size: 56 }) : pic,
        h('div.yd-row-text', h('b', title), line ? h('small', line) : null, bar === null ? null : h('span.yd-bar', { style: { '--p': String(bar) } })),
        h('div.yd-row-act', done ? h('span.yd-ok', { 'aria-label': t('v2-yard.today.doneAria') }, svgIcon('check', 24)) : act, done ? door : null));
    }
    const look = (name, args, key = 'v2-yard.look') => h('button.btn.btn--sky.btn--small', { type: 'button', 'data-sfx': 'own', dataset: { go: name }, on: { click: () => go(name, args) } }, h('span', t(key)));

    function render() {
      const v = view();
      if (!v.open) { fill(body, empty(t('v2-yard.today.none'), 'sun')); return; }
      const rows = [];
      let honey = true;                            // one honey button a view: what is ready first
      const sun = () => { const c = honey ? 'btn--small btn--sun' : 'btn--small'; honey = false; return c; };
      if (v.gift) {
        const cls = v.gift.claimed ? '' : sun();
        rows.push(row('gift', 'gift_box', t(v.gift.claimed ? 'v2-yard.today.giftDone' : 'v2-yard.today.gift'), v.gift.claimed ? t('v2-yard.today.giftNext') : giftWords(v.gift.reward),
          v.gift.claimed ? null : kit.button({ from: true, label: t('v2-yard.today.open'), cls, key: 'td:gift', type: 'claimGift', args: {}, data: { gift: 'claim' } }), { done: v.gift.claimed }));
      }
      const e = v.event;
      if (e) {
        if (e.prize) {
          rows.push(row('prize', prizePic(e.prize.give).icon, prizeName(e.prize.give), t('v2-yard.today.prize'),
            h(`button.btn.${sun().replace(' ', '.')}`, { type: 'button', 'data-sfx': 'own', dataset: { prize: String(e.prize.n), key: 'td:prize' }, on: { click: () => go('event', { claim: e.prize.n }) } }, h('span', t('v2-yard.event.take')))));
        }
        const line = e.nextStep ? t('v2-yard.today.flakes', { n: e.today, of: e.perDay }) : t('v2-yard.event.allDone');
        rows.push(row('snow', e.snow ? snowPic(ctx.store.state.farm.event.snow.n) : 'snowflake', t(e.snow ? 'v2-yard.snow.title' : 'v2-yard.event.title'), e.snow ? t('v2-yard.today.ball') : line,
          e.snow ? kit.button({ label: t('v2-yard.snow.roll'), cls: 'btn--small', key: 'td:snow', type: 'eventSnow', args: {}, data: { snow: 'roll' } }) : look('event'),
          { bar: e.snow ? null : Math.min(1, e.today / e.perDay) }));
      }
      if (v.tasks) {
        const a = v.tasks;
        const all = a.done >= a.all;
        rows.push(row('tasks', svgIcon('journal', 48), all ? t('v2-yard.today.tasksDone') : a.live?.line ?? t('v2-yard.today.tasks'),
          all ? null : t('v2-yard.today.tasksLine', { n: a.done + 1, of: a.all, have: Math.min(a.live?.n ?? 0, a.live?.qty ?? 0), need: a.live?.qty ?? 0 }),
          look('journal', { tab: 'week' }), { done: all, bar: all || !a.live ? null : a.live.n / Math.max(1, a.live.qty) }));
      }
      if (v.wagon) {
        const d = v.wagon;
        // the way to his whole wagon: the two days before are still on it (he has no tile in the Farm book)
        rows.push(row('wagon', dealPic(d.give, 56), cap(dealText(d.give)), t(d.mine ? 'v2-yard.wagon.mine' : 'v2-yard.today.wagon'), h('div.yd-two', buyButton(kit, ctx, d, 'btn--small'), look('wagon')), { done: d.mine, door: look('wagon') }));
      }
      const done = v.ready === 0;
      fill(body, h(`p.yd-day${done ? '.done' : ''}`, done ? t('v2-yard.today.allDone') : tn('v2-yard.today.ready', v.ready)), h('div.yd-rows', ...rows));
      kit.refresh();
    }
    update(true);
    return { update: () => update() };
  },
};
