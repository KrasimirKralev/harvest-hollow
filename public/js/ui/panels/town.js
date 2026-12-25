// Town Projects, the Hollow Village (GDD §5.9 v2 H4 + A5; L20, M1b; ui-weekly lane, wave 2): one project at a
// time. Ollie posts it once the farm has made three kinds of goods lately; the couple gives a goods bundle (three
// goods, piece by piece) and funds E(L) × (10 + 0.5 (n − 1)) hours of coins; once everything is in, the village
// builds it the next day, which pays 5 Acorns, a souvenir decor and a Memory Book page, and its landmark joins the
// village across the river (lit at night). The panel shows the stages (posted -> goods and coins -> building ->
// built), who gave what, and what it unlocks; the painted village strip shows every landmark so far.
// State and actions are the economy lane's (shared/rules/actions/town.js: `farm.town = { n, cur }`, townGive
// { item, qty }, townFund { coins }). Pure readers (`townView`, `townBadge`, `weeklyLines`) for node tests.
import { CONTENT, TOWN_PROJECT_RULES, itemOf, defOf } from '../../../../shared/content/index.js';
import * as TW from '../../../../shared/rules/actions/town.js';
import { systemLive } from '../../../../shared/rules/coop.js';
import { h, icon, svgIcon, fmt, playerMark, createKit, fill, price, hintable, phoneTitle } from './kit.js';
import { levelOf, available } from './core.js';
import { s as sv } from './art.js';
import { actionOf, banner, speech, lockedBody, leftText, need, toTop, fairView, fmtPts, tParts, num } from './fair.js';
import { bargeView } from './barge.js';
import { townsfolkView } from './townsfolk.js';
import { t, ctext, fmtPct, name as cname } from '../../i18n/index.js';
import { FESTIVAL_PAVILION } from '../../../../shared/content/index.js';

/** A Town Project's name and words in the language in effect (authored: the names table; the Festival Pavilion's tiers:
 *  text-b FESTIVAL_PAVILION['tier.<k>']). */
function projName(def) {
  if (!def) return t('weekly.town.newProject');
  if (!Number.isSafeInteger(def.tier)) return CONTENT.townProjects.has(def.id) ? cname(def.id) : def.name;
  const rows = FESTIVAL_PAVILION?.tiers ?? [];
  const k = Math.min(def.tier, rows.length);
  const base = ctext('FESTIVAL_PAVILION', `tier.${k}`, 'name', rows[k - 1]?.name ?? def.name);
  return def.tier <= rows.length ? base : t('weekly.town.pavRepeat', { name: base, n: def.tier });
}
function projText(def) {
  if (!def) return '';
  if (!Number.isSafeInteger(def.tier)) return ctext('townProjects', def.id, 'desc', def.text ?? '');
  const rows = FESTIVAL_PAVILION?.tiers ?? [];
  const k = Math.min(def.tier, rows.length);
  return ctext('FESTIVAL_PAVILION', `tier.${k}`, 'text', def.text ?? '');
}

const R = TOWN_PROJECT_RULES;
const byPid = ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0);

/** The live projects in order (four in M1b). */
export const liveProjects = () => [...CONTENT.townProjects.values()].filter((p) => systemLive(p)).sort((a, b) => a.n - b.n);

/** The open project as the panel draws it: goods with who gave what, the coins, the stage. */
function currentOf(state, c, now) {
  // Town Projects 25+ are the Festival Pavilion's tiers (M2; rules town.pavilionTier), not authored projects
  const def = CONTENT.townProjects.get(c.id) ?? (typeof TW.pavilionTier === 'function' ? TW.pavilionTier(c.n) : null);
  const goods = c.goods.map((g) => ({ item: g.item, name: itemOf(g.item) ? cname(g.item) : g.item, qty: g.qty, given: Math.min(g.qty, g.got),
    left: Math.max(0, g.qty - g.got), by: { ...g.by }, have: available(state, g.item) }));
  const stage = c.buildAt !== undefined ? (now >= c.buildAt ? 'built' : 'building') : 'gathering';
  return {
    id: c.id, def, name: projName(def), text: projText(def), n: c.n, souvenir: def ? def.souvenir : null,
    goods, need: c.coins, funded: Math.min(c.coins, c.paid), fundedBy: { ...c.by }, coinsLeft: Math.max(0, c.coins - c.paid),
    readyAt: c.buildAt ?? 0, goodsDone: goods.every((g) => g.left <= 0), coinsDone: c.paid >= c.coins, stage, acorns: R.acorns, at: c.at,
  };
}

/**
 * Everything the village panel draws, DOM-free.
 * @returns {{ live, open, unlock, level, has, projects, cur, built, donors, more, waiting, made, need }}
 */
export function townView(state, pid, now) {
  const level = levelOf(state);
  const live = systemLive(R);
  const open = live && level >= R.unlock;
  const tw = state.farm.town ?? null;
  const builtN = tw ? tw.n : 0;
  const cur = tw?.cur ? currentOf(state, tw.cur, now) : null;
  const statusOf = (p) => {
    if (p.n <= builtN) return 'built';
    if (cur && cur.id === p.id) return cur.stage === 'gathering' ? 'current' : 'building';
    return 'later';
  };
  const projects = liveProjects().map((p) => ({ id: p.id, name: projName(p), n: p.n, souvenir: p.souvenir, text: projText(p), status: statusOf(p) }));
  const donors = {};
  const add = (p, k, n) => {
    if (!(n > 0)) return;
    const d = donors[p] ?? (donors[p] = { coins: 0, goods: 0 });
    d[k] += n;
  };
  if (cur) {
    for (const [p, n] of Object.entries(cur.fundedBy)) add(p, 'coins', n);
    for (const g of cur.goods) for (const [p, n] of Object.entries(g.by)) add(p, 'goods', n);
  }
  // why Ollie has nothing pinned up: the next project waits for three kinds of goods made lately, or there is none
  let waiting = null;
  const made = tw && !cur ? TW.townCandidates(state, now).length : 0;
  if (open && !cur) {
    const next = liveProjects().find((p) => p.n === builtN + 1)
      ?? (typeof TW.pavilionTier === 'function' ? TW.pavilionTier(builtN + 1) : null);
    waiting = !next ? 'done' : made < R.goods ? 'goods' : 'soon';
  }
  const more = [...CONTENT.townProjects.values()].filter((p) => !systemLive(p)).length;
  // the Festival Pavilion's tiers built after the last authored project (M2), one line in "Built together"
  const tiers = typeof TW.pavilionTier === 'function' && TW.pavilionTier(projects.length + 1) ? Math.max(0, builtN - projects.length) : 0;
  const pavilion = tiers ? { id: R.repeatable, name: t('weekly.town.pavilion', { n: tiers }),
    text: projText(TW.pavilionTier(projects.length + tiers)), souvenir: TW.pavilionTier(projects.length + 1).souvenir } : null;
  const built = projects.filter((p) => p.status === 'built');
  return { live, open, unlock: R.unlock, level, has: Boolean(tw), projects, cur, built: pavilion ? [...built, pavilion] : built,
    donors, more, waiting, made, need: R.goods, pavilionTiers: tiers };
}

/** How much of the open project is in, 0..1: its goods and its coins weigh the same; all of it once the village builds. */
export function builtPart(c) {
  if (c.stage !== 'gathering') return 1;
  const need = c.goods.reduce((n, g) => n + g.qty, 0);
  const got = c.goods.reduce((n, g) => n + g.given, 0);
  return ((need ? got / need : 1) + (c.need ? c.funded / c.need : 1)) / 2;
}

/** The village's badge: '!' when the barn can give something the open project still needs. Pure. */
export function townBadge(state, pid, now) {
  const v = townView(state, pid, now);
  if (!v.open || !v.cur || v.cur.stage !== 'gathering') return null;
  return v.cur.goods.some((g) => g.left > 0 && g.have > 0) ? '!' : null;
}

/** The funding bar's segments: each farmer's coins in their colour, anything paid without a known donor in gold. */
export function fundSegments(state, c) {
  const out = [];
  let known = 0;
  for (const [p, n] of Object.entries(c.fundedBy).sort(byPid)) {
    if (!(n > 0)) continue;
    known += n;
    const pl = state.players?.[p];
    out.push({ pid: p, color: pl?.color ?? '#C9A36A', w: c.need ? n / c.need : 0, title: t('weekly.split.tip', { name: pl?.name ?? t('weekly.someone'), v: t('weekly.coins', { n }) }) });
  }
  const rest = c.funded - known;
  if (rest > 0) out.push({ pid: null, color: '#F5C542', w: c.need ? rest / c.need : 0, title: t('weekly.coins', { n: rest }) });
  return out;
}

/**
 * One short line per weekly system that is open on this farm, for the morning recap, the Journal's "This week" and
 * tooltips: [{ panel, icon, text }]. Pure (GDD §5.8: the recap names "the Fair and barge status").
 */
export function weeklyLines(state, pid, now) {
  const out = [];
  const f = fairView(state, pid, now);
  if (f.open && f.has && f.isOpen) {
    const pts = { p: fmtPts(f.p10), w: fmtPts(f.W10), left: leftText(f.closesAt, now) };
    // past the week's reference score W, "549 of 190 points" reads like a bug: the line drops "of W" (astra#10)
    const past = num(f.p10) >= num(f.W10) && num(f.W10) > 0;
    out.push({ panel: 'fair', icon: 'ribbon_rosette',
      text: f.medal ? t(past ? 'weekly.line.fairMedalPast' : 'weekly.line.fairMedal', { ...pts, medal: f.medal.name })
        : t(past ? 'weekly.line.fairPast' : 'weekly.line.fair', pts) });
  } else if (f.open && f.last && now - f.last.at < 2 * 86_400_000) {
    out.push({ panel: 'fair', icon: 'ribbon_rosette', text: f.last.name ? t('weekly.line.fairWon', { medal: f.last.name, p: fmtPts(f.last.p10), n: f.last.p10 / 10 })
      : t('weekly.line.fairNone', { p: fmtPts(f.last.p10), n: f.last.p10 / 10 }) });
  }
  const b = bargeView(state, pid, now);
  if (b.open && b.docked && b.total) {
    const args = { n: b.loaded, of: b.total, ready: b.ready, left: leftText(b.leavesAt, now) };
    out.push({ panel: 'barge', icon: 'wooden_crate',
      text: b.ready ? t('weekly.line.bargeReady', args) : t('weekly.line.barge', args) });
  } else if (b.open && !b.docked) {
    out.push({ panel: 'barge', icon: 'wooden_crate', text: t('weekly.line.bargeAway', { left: leftText(b.arrivesAt, now) }) });
  }
  const tf = townsfolkView(state, pid, now);
  if (tf.open && tf.posts.length) {
    const args = { n: tf.done, of: tf.posts.length, ready: tf.ready };
    out.push({ panel: 'townsfolk', icon: 'order_board', text: tf.ready ? t('weekly.line.folkReady', args) : t('weekly.line.folk', args) });
  }
  const v = townView(state, pid, now);
  if (v.open && v.cur) {
    const c = v.cur;
    const goods = c.goods.reduce((n, g) => n + g.given, 0);
    const all = c.goods.reduce((n, g) => n + g.qty, 0);
    const text = c.stage === 'gathering'
      ? t('weekly.line.town', { name: c.name, n: goods, of: all, pct: Math.floor((100 * c.funded) / Math.max(1, c.need)) })
      : c.stage === 'building' ? t('weekly.line.townBuilding', { name: c.name, left: leftText(c.readyAt, now) }) : t('weekly.line.townDone', { name: c.name });
    out.push({ panel: 'town', icon: c.souvenir ?? 'ferry_landing_souvenir', text });
  }
  return out;
}

// ---- the painted village strip (inline SVG: flat fills, ink outlines, light from the upper left) ----------------

const INK = '#3E2612';
const L = (o) => ({ stroke: INK, 'stroke-width': 2.2, 'stroke-linejoin': 'round', ...o });
const round = { 'stroke-linecap': 'round' };

/** One landmark silhouette (base line at y = 78, centred on 0). Built: full colour, warm windows; later: a sketch. */
function landmarkArt(id, status) {
  const g = sv('g', { class: `wk-lm s-${status}` });
  const lit = status === 'built';
  const win = lit ? '#FFD76A' : '#9FB7C9';
  const sketch = status === 'later';
  const paint = (c) => (sketch ? 'none' : c);
  const wall = paint('#F4E3C1');
  const add = (...els) => g.append(...els.filter(Boolean));
  switch (id) {
    case 'ferry_landing':
      add(sv('path', L({ d: 'M-34 78 h52 v6 h-52 z', fill: paint('#B07A43') })),
        sv('path', L({ d: 'M-30 84 v8 M-12 84 v8 M6 84 v8', fill: 'none' })),
        sv('path', L({ d: 'M8 86 q14 10 34 0 l-4 -8 h-26 z', fill: paint('#4A7FE8') })),
        sv('path', L({ d: 'M16 78 v-12 h14 v12', fill: wall })),
        sv('rect', { x: 20, y: 69, width: 6, height: 5, fill: win, stroke: INK, 'stroke-width': 1.4 }),
        sv('path', L({ d: 'M-26 78 v-26 M-26 52 h8', fill: 'none' })),
        sv('circle', { cx: -18, cy: 55, r: 3.2, fill: lit ? '#FFD76A' : '#E9E2D0', stroke: INK, 'stroke-width': 1.4 }));
      break;
    case 'chapel':
      add(sv('path', L({ d: 'M-22 78 v-30 l22 -16 l22 16 v30 z', fill: wall })),
        sv('path', L({ d: 'M-26 50 l26 -20 l26 20', fill: 'none', stroke: sketch ? INK : '#8A5224', 'stroke-width': 4 })),
        sv('path', L({ d: 'M-6 34 v-22 h12 v22', fill: wall })),
        sv('path', L({ d: 'M-9 13 l9 -14 l9 14 z', fill: paint('#6B3E75') })),
        sv('circle', { cx: 0, cy: 47, r: 6, fill: win, stroke: INK, 'stroke-width': 1.6 }),
        sv('path', L({ d: 'M-6 78 v-12 q6 -7 12 0 v12', fill: paint('#8A5224') })));
      break;
    case 'bandstand':
      add(sv('path', L({ d: 'M-30 78 h60 v-6 h-60 z', fill: paint('#D9C49A') })),
        sv('path', L({ d: 'M-24 72 v-26 M-8 72 v-26 M8 72 v-26 M24 72 v-26', fill: 'none' })),
        sv('path', L({ d: 'M-32 47 q32 -34 64 0 z', fill: paint('#2BB3A3') })),
        sv('path', L({ d: 'M0 22 v-12 l10 4 l-10 4', fill: paint('#F5C542') })),
        lit ? sv('path', { d: 'M-26 60 q26 8 52 0', fill: 'none', stroke: '#FFD76A', 'stroke-width': 2, 'stroke-dasharray': '1 4', ...round }) : null);
      break;
    case 'schoolhouse':
      add(sv('path', L({ d: 'M-34 78 v-28 h68 v28 z', fill: wall })),
        sv('path', L({ d: 'M-38 51 l38 -22 l38 22 z', fill: paint('#C8473A') })),
        sv('path', L({ d: 'M-6 32 v-12 h12 v12', fill: wall })),
        sv('path', L({ d: 'M-9 21 l9 -9 l9 9 z', fill: paint('#C8473A') })),
        sv('rect', { x: -26, y: 56, width: 10, height: 9, fill: win, stroke: INK, 'stroke-width': 1.5 }),
        sv('rect', { x: 16, y: 56, width: 10, height: 9, fill: win, stroke: INK, 'stroke-width': 1.5 }),
        sv('path', L({ d: 'M-5 78 v-13 h10 v13', fill: paint('#8A5224') })));
      break;
    default:
      add(sv('path', L({ d: 'M-24 78 v-26 h48 v26 z', fill: wall })),
        sv('path', L({ d: 'M-28 53 l28 -20 l28 20 z', fill: paint('#C8473A') })),
        sv('rect', { x: -6, y: 60, width: 12, height: 10, fill: win, stroke: INK, 'stroke-width': 1.5 }));
  }
  if (status === 'building' || status === 'current') {
    g.append(sv('path', { d: 'M-30 78 v-44 M30 78 v-44 M-30 40 h60 M-30 58 h60 M-30 40 l60 18', fill: 'none', stroke: '#8A5224',
      'stroke-width': 2.4, class: 'wk-scaffold', ...round }));
  }
  if (sketch) g.append(sv('text', { x: 0, y: 62, 'text-anchor': 'middle', class: 'wk-lm-q' }, '?'));
  return g;
}

/** A round tree of the village (two greens, a trunk). */
function tree(x, y, r) {
  return sv('g', { class: 'wk-tree' },
    sv('rect', { x: x - 1.6, y: y - 2, width: 3.2, height: 9, fill: '#7A4E2A' }),
    sv('circle', { cx: x, cy: y - r * 0.6, r, fill: '#5E9E3B', stroke: '#3F7A2A', 'stroke-width': 1.4 }),
    sv('circle', { cx: x - r * 0.3, cy: y - r * 0.95, r: r * 0.45, fill: '#7CC243' }));
}

/** A small cloud of two ellipses. */
function cloud(x, y, k) {
  return sv('g', { class: 'wk-cloud', opacity: 0.9 },
    sv('ellipse', { cx: x, cy: y, rx: 22 * k, ry: 7 * k, fill: '#FFFFFF' }),
    sv('ellipse', { cx: x + 10 * k, cy: y - 5 * k, rx: 12 * k, ry: 7 * k, fill: '#FFFFFF' }));
}

/**
 * The lots the strip draws (M2 has 24 projects: drawn all at once their names collide): the newest built ones, the
 * current one and the next few, at most `max`; `after` = the later ones left out (drawn as "+N more"). Pure.
 */
export function stripWindow(projects, max = 6) {
  if (projects.length <= max) return { list: projects, after: 0 };
  const cur = projects.findIndex((p) => p.status !== 'built');
  const at = cur < 0 ? projects.length : cur;
  const start = Math.max(0, Math.min(at - 2, projects.length - max));
  return { list: projects.slice(start, start + max), after: Math.max(0, projects.length - start - max) };
}

/** The village across the river: the live landmarks along the lane, built ones lit, the current one in scaffolding. */
export function villageStrip(projects, { more = 0 } = {}) {
  const n = Math.max(projects.length, 1);
  const w = 1000;
  const tail = more ? 110 : 0;
  const step = (w - 60 - tail) / n;
  const built = projects.filter((p) => p.status === 'built').length;
  const svg = sv('svg', { viewBox: `0 0 ${w} 132`, class: 'wk-village', role: 'img', preserveAspectRatio: 'xMidYMid meet', // i18n-ok: an SVG keyword
    'aria-label': t('weekly.town.stripLabel', { n: built, of: projects.length }) });
  svg.append(
    sv('defs', {}, sv('linearGradient', { id: 'wk-river', x1: 0, y1: 0, x2: 0, y2: 1 },
      sv('stop', { offset: '0', 'stop-color': '#8FD3FF' }), sv('stop', { offset: '1', 'stop-color': '#4AA8E8' }))),
    cloud(w * 0.12, 18, 1), cloud(w * 0.55, 12, 0.8), cloud(w * 0.86, 22, 1.1),
    sv('path', { d: `M0 64 q${w * 0.15} -26 ${w * 0.3} -12 t${w * 0.35} -6 t${w * 0.35} 4 V96 H0 z`, fill: '#BFD9A0' }),
    sv('path', { d: `M0 72 q${w / 4} -12 ${w / 2} -4 t${w / 2} 2 V120 H0 z`, fill: '#9BD46A' }),
    sv('path', { d: `M0 88 q${w / 3} -6 ${w / 2} 0 t${w / 2} -2 V120 H0 z`, fill: '#7CC243' }),
    sv('path', { d: `M30 91 C ${w * 0.3} 85, ${w * 0.6} 95, ${w - 30} 89`, fill: 'none', stroke: '#E9D3A0', 'stroke-width': 7, ...round }),
    sv('path', { d: `M0 104 q${w / 4} -6 ${w / 2} 0 t${w / 2} 0 V132 H0 z`, fill: 'url(#wk-river)' }),
    sv('path', { d: `M10 112 h40 M${w * 0.3} 117 h50 M${w * 0.62} 110 h36 M${w - 70} 118 h44`, stroke: '#FFFFFF',
      'stroke-opacity': 0.55, 'stroke-width': 2, ...round }),
  );
  // trees between the lots, and at both ends
  for (let i = 0; i <= n; i++) {
    const x = 30 + i * step;
    svg.append(tree(x - 9, 86, 9), tree(x + 8, 89, 6.5));
  }
  projects.forEach((p, i) => {
    const x = 30 + step * (i + 0.5);
    const g = landmarkArt(p.id, p.status);
    g.setAttribute('transform', `translate(${x} 7)`);
    svg.append(g, sv('text', { x, y: 126, 'text-anchor': 'middle', class: `wk-lm-name s-${p.status}` },
      p.status === 'later' ? t('weekly.town.lot', { n: p.n }) : p.name));
  });
  if (more) {
    const x = w - tail / 2 - 10;
    // the words outside the faded lot (inside its .5 group "+18 more" was 2.5:1, QA r2 a11y pass), like the lots' names
    svg.append(sv('g', { class: 'wk-lm s-later' }, sv('path', L({ d: `M${x - 18} 85 v-22 h36 v22`, fill: 'none', 'stroke-dasharray': '4 4' }))),
      sv('text', { x, y: 126, 'text-anchor': 'middle', class: 'wk-lm-name s-later' }, t('weekly.town.more', { n: more })));
  }
  return svg;
}

// ---- the panel --------------------------------------------------------------------------------------------------

const OLLIE_KEYS = ['start', 'coins', 'building', 'built', 'waiting', 'goods', 'done'];
const OLLIE = Object.fromEntries(OLLIE_KEYS.map((k) => [k, null]));
for (const k of OLLIE_KEYS) Object.defineProperty(OLLIE, k, { get: () => t(`weekly.town.ollie.${k}`), enumerable: true });

const STAGES = [['posted', 'weekly.town.stage.posted'], ['gather', 'weekly.town.stage.gather'], ['building', 'weekly.town.stage.building'], ['built', 'weekly.town.stage.built']];

function ollieLine(v) {
  const c = v.cur;
  if (!c) return OLLIE[v.waiting] ?? OLLIE.waiting;
  if (c.stage === 'built') return OLLIE.built;
  if (c.stage === 'building') return OLLIE.building;
  return c.goodsDone ? OLLIE.coins : OLLIE.start;
}

export const townPanel = {
  get title() { return phoneTitle('weekly.town.title', 'weekly.town.titleShort'); },
  icon: 'ferry_landing_souvenir',
  size: 'full',
  topics: ['town', 'inventory', 'overflow', 'wallet', 'xp', 'players', 'made'],
  mount(body, ctx) {
    const kit = createKit(ctx);
    const giveType = () => actionOf('townGive');
    const fundType = () => actionOf('townFund');
    const sig = () => {
      const st = ctx.store.state;
      const v = townView(st, ctx.store.pid, ctx.now());
      const c = v.cur;
      return [v.open, v.has, c && [c.id, c.stage, c.goods.map((g) => [g.given, g.have, g.by]), c.funded, c.fundedBy], v.built.length,
        v.waiting, Math.floor(st.farm.wallet.coins / 1000)];
    };
    const update = kit.memo(body, sig, render);
    ctx.every(60_000, () => update());

    function render() {
      const st = ctx.store.state;
      const now = ctx.now();
      const v = townView(st, ctx.store.pid, now);
      if (!v.open) {
        fill(body, lockedBody('e', t('weekly.town.title'), [
          t('weekly.town.locked.1'),
          t('weekly.town.locked.2'),
          t('weekly.town.locked.3'),
        ], v.unlock, v.level, v.live));
        return;
      }
      const c = v.cur;
      const board = ctx.ui.panels.has('townsfolk')
        ? h('button.btn.btn--paper.btn--small.wk-board-link', { type: 'button', 'data-sfx': 'own', on: { click: () => ctx.ui.panels.open('townsfolk') } },
          svgIcon('letter', 20), t('weekly.town.board'))
        : null;
      // (v2) the picture of what is being built and the one thing to do come first; the village so far stands below
      const village = h('section.wk-village-sec', banner('e', t('weekly.town.banner'), v.pavilionTiers ? t('weekly.town.bannerPavilion', { n: v.pavilionTiers })
        : t('weekly.town.bannerSub', { n: v.built.length, of: v.projects.length }), { chip: board }),
      (() => { const sw = stripWindow(v.projects); // a phone scrolls the village sideways: the keyboard can too (a named, focusable region; axe scrollable-region-focusable)
        return h('div.wk-village-wrap', { role: 'region', tabindex: '0', 'aria-label': t('weekly.town.villageAria') }, villageStrip(sw.list, { more: sw.after + v.more })); })());
      fill(body,
        h('div.wk-town-cols',
          h('section.wk-col', c ? leadCard(st, v, c, now) : null, speech('ollie', ollieLine(v), null, 64), c ? goodsCard(st, v, c) : waitingCard(v)),
          h('section.wk-col.wk-side', c ? rewardCard(c) : null, builtCard(v))),
        village);
      kit.refresh();
      kit.tick();
    }

    function stagesEl(c) {
      const at = c.stage === 'built' ? 3 : c.stage === 'building' ? 2 : 1;
      return h('ol.wk-stages', { 'aria-label': t('weekly.town.stageLabel', { stage: t(STAGES[at][1]) }) }, ...STAGES.map(([id, label], i) =>
        h(`li${i < at ? '.done' : i === at ? '.now' : ''}`, { dataset: { stage: id } },
          h('span.wk-stage-dot', i < at ? svgIcon('check', 14) : String(i + 1)), h('span', t(label)))));
    }

    function goodRow(st, g) {
      const gT = giveType();
      const can = Math.min(g.left, g.have);
      const donors = Object.entries(g.by).sort(byPid)
        .map(([p, n]) => (st.players?.[p] ? h('span.wk-donor', playerMark(p, st.players[p]), fmt(n)) : null));
      return h(`div.wk-good${g.left <= 0 ? '.done' : ''}`, { dataset: { item: g.item } },
        hintable(icon(g.item, { size: 48 }), g.item, { need: g.left }),
        h('div.wk-good-text', h('b', g.name), h('span.wk-good-n', `${fmt(g.given)} / ${fmt(g.qty)}`),
          h('span.wk-good-bar', { style: { '--p': String(g.qty ? g.given / g.qty : 0) } }),
          h('span.wk-donors', ...donors, g.left > 0 ? h('small.wk-good-have', t('weekly.inBarn', { n: g.have })) : null)),
        g.left <= 0 ? h('span.wk-good-ok', svgIcon('check', 22))
          : h('div.wk-good-acts',
            kit.button({ label: t('weekly.town.giveN', { n: 1 }), cls: 'btn--small btn--paper', key: `tg:${g.item}:1`, type: gT, args: { item: g.item, qty: 1 },
              hint: need(g.item, 1), data: { give: g.item } }),
            can > 1 ? kit.button({ label: t('weekly.town.giveN', { n: can }), cls: 'btn--small', key: `tg:${g.item}:n`, type: gT,
              args: { item: g.item, qty: can } }) : null));
    }

    /** The coins: the bar in the givers' colours, a tenth at a tap with its price on it, the rest beside it once it fits. */
    function fundEl(st, c) {
      const fT = fundType();
      const coins = st.farm.wallet.coins;
      const tenth = Math.min(c.coinsLeft, Math.max(1, Math.ceil(c.need / 10)));
      const pay = (n, words, cls, i) => kit.button({ label: h('span.wk-pay', h('span', words), price({ coins: n })), cls, key: `tf:${i}`, type: fT, args: { coins: n },
        data: { fund: String(n) }, hint: { coins: Math.max(0, n - coins) } });
      const last = tenth >= c.coinsLeft;
      return h('div.wk-fund',
        h('div.wk-fund-head', svgIcon('coin', 26), h('b', t('weekly.town.funding')), h('span', t('weekly.town.coinsOf', { n: c.funded, of: c.need }))),
        h('span.wk-fund-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(c.need), 'aria-valuenow': String(c.funded),
          'aria-label': t('weekly.town.coinsOf', { n: c.funded, of: c.need }) },
        ...fundSegments(st, c).map((sg) => h('i', { style: { '--who': sg.color, '--w': String(sg.w) }, title: sg.title }))),
        c.coinsLeft > 0
          ? h('div.wk-fund-acts', pay(tenth, last ? t('v2-yard.town.last') : t('v2-yard.town.tenth', { pct: fmtPct(10) }), 'wk-pay-lead', 0),
            !last && coins >= c.coinsLeft ? pay(c.coinsLeft, t('v2-yard.town.last'), 'btn--paper', 1) : null)
          : h('p.wk-fund-ok', svgIcon('check', 18), t('weekly.town.funded')));
    }

    /** What is being built: its picture fills with colour as goods and coins come in; under it the tenth to pay. */
    function leadCard(st, v, c, now) {
      const gathering = c.stage === 'gathering';
      const when = c.readyAt > now ? t('weekly.town.readyIn', { left: leftText(c.readyAt, now) })
        : c.stage === 'built' ? t('weekly.town.lightsUp') : t('weekly.town.tomorrow');
      const p = builtPart(c);
      const pic = c.souvenir ?? 'ferry_landing_souvenir';
      return h('section.wk-project.wk-lead', { dataset: { project: c.id ?? '' } },
        h('div.wk-lead-art', { style: { '--p': String(p) }, role: 'img', 'aria-label': `${c.name}: ${fmtPct(Math.floor(p * 100))}` },
          h('span.wk-lead-pic', icon(pic, { size: 132, cls: 'ghost' }), icon(pic, { size: 132, cls: 'real' })),
          h('b.wk-lead-pct', fmtPct(Math.floor(p * 100)))),
        h('div.wk-project-head', h('div', h('small', t('weekly.town.projectN', { n: c.n, of: v.projects.length + v.more })), h('h3', c.name), c.text ? h('p', c.text) : null)),
        gathering ? fundEl(st, c) : h('div.wk-building', svgIcon('hammer', 30),
          h('div', h('b', c.stage === 'built' ? t('weekly.line.townDone', { name: c.name }) : t('weekly.town.building', { name: c.name })), h('span', when))),
        stagesEl(c));
    }

    function goodsCard(st, v, c) {
      const gathering = c.stage === 'gathering';
      const donors = Object.keys(v.donors).length ? donorsEl(st, v) : null;
      if (!gathering) return donors ? h('section.wk-project', donors) : null;
      return h('section.wk-project',
        h('h4.wk-sub', t('weekly.town.goodsHead'), h('small', t('weekly.town.goodsNote'))),
        h('div.wk-goods', ...(c.goods.length ? c.goods.map((g) => goodRow(st, g)) : [h('p.wk-muted', t('weekly.town.writing'))])),
        donors);
    }

    function donorsEl(st, v) {
      return h('div.wk-donor-list', h('b', t('weekly.town.given')), ...Object.entries(v.donors).sort(byPid).map(([p, d]) => {
        const pl = st.players?.[p];
        const what = [d.goods ? t('weekly.town.goods', { n: d.goods }) : null, d.coins ? t('weekly.coins', { n: d.coins }) : null].filter(Boolean).join(' · ');
        return h('span.wk-donor-row', pl ? playerMark(p, pl) : null, h('span', pl ? pl.name : t('weekly.someone')), h('small', what));
      }));
    }

    function rewardCard(c) {
      return h('section.wk-card.wk-reward', h('h3.pn-h', h('span', t('weekly.town.whenBuilt'))),
        h('ul.wk-reward-list',
          h('li', svgIcon('acorn', 26), h('span', tParts('weekly.town.rwAcorns', { b: h('b', t('weekly.acorns', { n: c.acorns })) }))),
          c.souvenir ? h('li', icon(c.souvenir, { size: 32 }), h('span', tParts('weekly.town.rwSouvenir', { b: h('b', defOf(c.souvenir) ? cname(c.souvenir) : t('weekly.town.aSouvenir')) }))) : null,
          h('li', svgIcon('book', 26), h('span', tParts('weekly.town.rwPage', { b: h('b', t('weekly.town.rwPageB')) }))),
          h('li', svgIcon('sun', 26), h('span', tParts('weekly.town.rwJoins', { b: h('b', t('weekly.town.rwJoinsB', { name: c.name })) })))));
    }

    function waitingCard(v) {
      if (v.waiting === 'done') {
        return h('div.wk-empty', svgIcon('star', 44), h('p', t('weekly.town.allBuilt')),
          h('small', t('weekly.town.allBuiltNote')));
      }
      if (v.waiting === 'goods') {
        return h('div.wk-empty', svgIcon('hammer', 44), h('p', t('weekly.town.waitGoods')),
          h('small', t('weekly.town.waitGoodsNote', { n: v.need, made: v.made })));
      }
      return h('div.wk-empty', svgIcon('hammer', 44), h('p', t('weekly.town.waitSoon')));
    }

    function builtCard(v) {
      return h('section.wk-card', h('h3.pn-h', h('span', t('weekly.town.builtHead'))),
        v.built.length ? h('ul.wk-built', ...v.built.map((b) => h('li', icon(b.souvenir, { size: 32 }), h('span', h('b', b.name), h('small', b.text)))))
          : h('p.wk-muted', t('weekly.town.nothingYet', { name: v.projects[0]?.name ?? t('weekly.town.ferry') })));
    }

    update(true);
    requestAnimationFrame(() => toTop(ctx));
    return { update: () => update() };
  },
};
