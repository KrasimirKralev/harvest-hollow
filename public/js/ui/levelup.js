// Confirmed-only celebrations (GDD §7.2, tech §0 #15): level-up (240 BPM: four confetti pulses 250 ms apart, light
// rays behind a big star, the banner drops with outBack, then a NON-modal unlock banner with "Show me"), personal
// titles, achievements (a rosette slides in from the right edge and swings), quest letters, duets and together
// moments, and the Level-up Bloom (owner rule 2026-10-04: a new level finishes everything growing): a sparkle wave over
// every crop, tree and animal that just finished and the "New level! Everything on the farm is ready" card, on both
// screens. Nothing here ever blocks input: the overlay has pointer-events: none. ui-shell lane.
//
//   celebrate(ev)            one confirmed event from store 'celebrate' (CELEBRATIONS) or a personal levelUp
//   unlocksFor(level)        the things and systems that arrive at `level` (pure; tests)
//   bloomCounts(state, ids)  what a Bloom finished, by kind: { crops, trees, animals } (pure; tests)
//
// Release 1.0 (life-feel lane, rel-life-feel.md):
//   S6 (ux-first#10, #20, feel#13; critique#16): the unlock card lists CONTENT only (crops, buildings, animals ...); the
//     systems a level opens keep coming one at a time through the rules' drip (nextSystemCard, DRIP_FEED.minGapMs of
//     play apart), shown by maybeSystemCard; no client queue. Personal-level cards ("You are now a Weed Puller!") are
//     hidden below farm level PERSONAL_FROM. `body.celebrating` for the ~2.5 s level-up overlay fades the coach card and
//     the stroke chip (the level ribbon used to sit on the coach card's border); the rewards are icon chips that fly
//     into their pills (render/fx.js `levelLoot` from the chips).
//   M29 (critique#32): maybeSystemCard shows features' 1.0 drip cards (Meet Harvey, the gift intro, the brush tip,
//     "New in 1.0"): their words from `card.key` (area 'feat'), their Show me from `card.show` ('gift', 'farmbook',
//     'harvey' or { panel, args }), never while the coach card is visible (coachVisible), with { helper, now }.
//   cardShowMe(show, S) -> fn | null   the Show me of a drip card (pure-ish; tests)
import { CONTENT, ALMANAC, isLive, levelFromXp, defOf } from '../../../shared/content/index.js';
import { ACTIONS } from '../../../shared/rules/index.js';
import { nextSystemCard, v2NewsDue } from '../../../shared/rules/actions/social.js';
import { lazyImport, importFailed } from '../net/lazy.js';
import { legacyRewardAt } from '../../../shared/rules/actions/legacy.js';
import { BOOSTS } from '../../../shared/content/index.js';
import { h, icon, svgIcon, fmt, fmtDuration, touchPlayer, touchText } from './dom.js';
import { unlockName, unlockIcon, unlockRows, titleWord } from './hud.js';
import { bloomLine } from './toasts.js';
import { t, tn, N, name as cname, ctext, list, retell, has } from '../i18n/index.js';
import { coachVisible } from './tutorial.js';
import { beat } from './beat.js';
import { freeToPlace } from './toolbar.js';

/** S6 (ux-first#20): personal-level cards ("You are now a Seed Sower!") start at this farm level. */
export const PERSONAL_FROM = 5;
/** Up to this farm level a phone shows a Bloom without its card (version 2). */
const QUIET_BLOOM = 5;
/** The chip "New in version 2" comes on this many visits at most while nobody answers it. */
const V2_CHIPS = 2;
/** Counts one unanswered chip on this device; true when it was the last. */
function lastV2Chip() {
  try {
    const n = Number(localStorage.getItem('hh.v2chip') ?? 0) + 1;
    localStorage.setItem('hh.v2chip', String(n));
    return n >= V2_CHIPS;
  } catch { return true; }
}
/** S6: how long `body.celebrating` holds (the overlay's star, rays and ribbon). */
export const CELEBRATING_MS = 2500;
/** The star, its words and the way out. */
const STAR_MS = 3000;
/** More things than this ripen under one light: the frames are the light's (showLevelUp). */
const BIG_BLOOM = 24;

/**
 * M29: what a drip card's Show me does, from features' `card.show`: 'gift' (the gift sheet), 'farmbook' (the Farm book),
 * 'harvey' (the helper, when this farm offers it), { panel, args } (a registered panel); null when nothing fits. The
 * older system cards keep FEATURE_PANELS (`legacyId`).
 */
export function cardShowMe(show, S, legacyId = null) {
  const ui = S.ui;
  if (show === 'v2') return ui?.panels?.has?.('v2') ? () => ui.panels.open('v2') : null;
  if (show === 'guide') return ui?.panels?.has?.('guide') ? () => ui.panels.open('guide') : null;
  if (show === 'gift') return ui?.panels?.has?.('gift') ? () => ui.panels.open('gift') : null;
  if (show === 'farmbook') return ui?.farmBook?.open ? () => ui.farmBook.open() : ui?.panels?.has?.('menu') ? () => ui.panels.open('menu') : null;
  if (show === 'harvey') return S.harness?.open ? () => S.harness.open() : null;
  if (show && typeof show === 'object' && typeof show.panel === 'string') {
    return ui?.panels?.has?.(show.panel) ? () => ui.panels.open(show.panel, show.args ?? {}) : null;
  }
  const legacy = legacyId ? FEATURE_PANELS[legacyId] : null;
  return legacy && ui?.panels?.has?.(legacy.panel) ? () => ui.panels.open(legacy.panel, legacy.args) : null;
}

/** QA r4 L4-06: a quest card's line; a done line that says its title is said alone (not the title twice). */
export function questLine(title, done) {
  const d = String(done).toLocaleLowerCase();
  const n = String(title).trim().toLocaleLowerCase();
  const w = (c) => /[\p{L}\p{N}]/u.test(c);
  for (let i = n ? d.indexOf(n) : -1; i >= 0; i = d.indexOf(n, i + 1)) if (!w(d.charAt(i - 1)) && !w(d.charAt(i + n.length))) return done;
  return t('moments.quest.line', { title, done });
}

/** A word that can be said again after a language switch: its catalog line (i18n retell), else the text as given. */
const told = (v) => retell(v) ?? (() => v);

const SHOWN_FAMILIES = ['machines', 'soil', 'crops', 'trees', 'animals', 'homes', 'buildings', 'recipes', 'feeds', 'tools', 'decor', 'expansions', 'parcels', 'barn'];

/**
 * Version 2 (gameplay audit G5): the first five levels name one new thing each, the one the farmer can use at once (level
 * 3's Windmill and level 4's Apple Tree are what Grandma speaks of next). A card with five things on it taught none of
 * them; the others are in the Market, the seed picker and the build tray all the same. Presentation only.
 */
export const ONE_NEW = Object.freeze({ 2: 'carrot', 3: 'mill', 4: 'apple_tree', 5: 'creek_hill' });
/** The things a level's card names: one for the first five levels, all of them from level 6 on. Pure. */
export function newsAt(level, own = null) {
  const { things } = unlocksFor(level, own);
  const one = things.find((x) => x.id === ONE_NEW[level]);
  return one ? [one] : things;
}

/** What a level brings: things (with icons) in display order, and the system names (features). Pure. */
export function unlocksFor(level, own = null) {
  const rows = unlockRows(level, own);
  const things = [];
  for (const fam of SHOWN_FAMILIES) {
    for (const r of rows) if (r.family === fam) things.push({ ...r, name: unlockName(r), icon: unlockIcon(r) });
  }
  const systems = rows.filter((r) => r.family === 'features').map((r) => ({ ...r, name: unlockName(r), card: CONTENT.features.get(r.id)?.card ?? null }));
  return { things, systems };
}

/**
 * Does a show hold still? The player's motion pick (body.motion-reduced, set by settings.js, which mirrors the OS for
 * "Like this device"); the OS setting only before settings applied a pick (QA r2 S2-15: "Full" under an OS that asks
 * for reduced motion moved the 3D view only).
 */
export function motionStill() {
  const b = globalThis.document?.body;
  if (b?.classList?.contains('motion-reduced')) return true;
  if (b?.classList?.contains('motion-set')) return false;
  return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

/** What a Level-up Bloom finished (its `ids`), by kind, for the card: a Giant counts its nine plots. Pure. */
export function bloomCounts(state, ids, breed = false) {
  const out = { crops: 0, trees: 0, animals: breed ? 1 : 0 };      // the Breeding Barn's baby is ready too
  const objs = state && state.farm ? state.farm.objects : {};
  for (const id of Array.isArray(ids) ? ids : []) {
    const o = Object.hasOwn(objs, id) ? objs[id] : null;
    const d = o && defOf(o.def);
    if (!d) continue;
    if (d.kind === 'plot') out.crops++;
    else if (d.kind === 'tree') out.trees++;
    else if (d.layer === 'none') out.animals++;
  }
  return out;
}

/** The building that makes a recipe or feed (its def id), or null. */
function makerOf(id) {
  const r = CONTENT.recipes.get(id) || (CONTENT.feeds && CONTENT.feeds.get(id));
  return r ? r.building ?? null : null;
}

/**
 * Which panel + tab "Show me" opens for an unlock row (the first one that is registered wins). A recipe opens the
 * building that makes it, focused on that recipe (the Journal has no recipe tab: it used to land on Letters;
 * QA wave 1 UI-13); with no such building on the farm yet, the Market shows the building to buy. `state` is
 * optional (tests pass it; without it a recipe goes to the Market's buildings).
 */
export function showMeTarget(row, state = null) {
  switch (row.family) {
    case 'crops': return { panel: 'market', args: { tab: 'seeds', focus: row.id } };
    case 'trees': return (state?.farm?.storage?.[row.id] ?? 0) > 0 ? { tray: row.id } : { panel: 'market', args: { tab: 'trees', focus: row.id } };
    case 'animals': case 'homes': return { panel: 'market', args: { tab: 'animals', focus: row.id } };
    // a free building the farm has none of waits in the build tray: Grandma's Windmill at level 3 (ui-shell QA r2 S2-01)
    case 'buildings': return state && freeToPlace(state).includes(row.id) ? { tray: row.id }
      : { panel: 'market', args: { tab: 'buildings', focus: row.id } };
    case 'decor': return { panel: 'market', args: { tab: 'decor', focus: row.id } };
    case 'tools': return { panel: 'market', args: { tab: 'tools', focus: row.id } };
    case 'expansions': case 'parcels': return { panel: 'expansion', args: { id: row.id } };
    case 'barn': return { panel: 'barn', args: {} };
    case 'machines': return { panel: 'shed', args: { machine: row.id } };
    case 'soil': return { panel: 'shed', args: { machine: 'soil' } };
    case 'recipes': case 'feeds': {
      const b = makerOf(row.id);
      const objs = state ? state.farm.objects : null;
      const id = b && objs ? Object.keys(objs).sort().find((k) => objs[k].def === b) : null;
      if (id) return { panel: 'building', args: { id, focus: row.id } };
      return b && defOf(b) ? { panel: 'market', args: { tab: 'buildings', focus: b } } : null;
    }
    // a new SYSTEM: the panel that explains it, when that panel is registered (ui-collect, ui-weekly; wave 2)
    case 'features': return FEATURE_PANELS[row.id] ?? null;
    default: return null;
  }
}

/** The panel a system unlock opens ("Show me" on the level tour and on the drip-fed system card). */
export const FEATURE_PANELS = Object.freeze({
  collections: { panel: 'collections', args: {} }, restoration: { panel: 'restoration', args: {} },
  farm_beauty: { panel: 'beauty', args: {} }, decor_sets: { panel: 'decorsets', args: { tab: 'sets' } },
  masterwork: { panel: 'decorsets', args: { tab: 'masterwork' } }, county_fair: { panel: 'fair', args: {} },
  barge: { panel: 'barge', args: {} }, town_projects: { panel: 'town', args: {} }, townsfolk: { panel: 'townsfolk', args: {} },
  pets: { panel: 'pets', args: {} },
  // M2 (ui-home's panels)
  nursery: { panel: 'nursery', args: {} }, breeding: { panel: 'breeding', args: {} }, fishing: { panel: 'fishing', args: {} },
  grand_decor: { panel: 'grandDecor', args: {} }, restoration_4: { panel: 'farmhouse', args: { tab: 'restore' } },
  restoration_5: { panel: 'farmhouse', args: { tab: 'restore' } }, restoration_6: { panel: 'farmhouse', args: { tab: 'room' } },
  // M2 (ui-league's panels and the existing ones the M2 systems live in)
  perks: { panel: 'perks', args: {} }, rested_xp: { panel: 'perks', args: {} }, seasonal_track: { panel: 'seasonTrack', args: {} },
  horse_show: { panel: 'horseShow', args: {} }, fair_league: { panel: 'league', args: {} },
  friendly_duel: { panel: 'duel', args: {} }, legacy: { panel: 'legacy', args: {} }, showcase: { panel: 'beauty', args: {} },
  hamper_double: { panel: 'fair', args: {} }, carousel_set: { panel: 'decorsets', args: { tab: 'sets' } },
  gold_mastery: { panel: 'journal', args: { tab: 'mastery' } },
  second_feed_mill: { panel: 'market', args: { tab: 'buildings', focus: 'feed_mill' } },
  second_pie_oven: { panel: 'market', args: { tab: 'buildings', focus: 'pie_oven' } },
  bees: { panel: 'market', args: { tab: 'animals', focus: 'beehive' } }, truffles: { panel: 'market', args: { tab: 'animals', focus: 'pig_pen' } },
  // wave 4b (owner wishes 2026-10-05): the Acorn treasures, the homes that grow with their flock
  acorn_shop: { panel: 'market', args: { tab: 'acorn' } }, growing_homes: { panel: 'market', args: { tab: 'animals' } },
});

const CONFETTI = ['#FFC83D', '#E8554A', '#4AA8E8', '#5DBB3F', '#FF7A8A', '#FFFFFF', '#9B6BD6'];

export function createLevelup(S) {
  const { store, view, ui } = S;
  const layer = document.getElementById('celebrate');
  let showing = null;
  let queue = [];
  let toursAfter = [];        // lower levels of one level-up batch: toured on the same card as the top level

  const still = motionStill;

  function confettiPulse(delay) {
    if (still()) return;
    for (let i = 0; i < 18; i++) {
      const c = h('i.confetto', { style: { background: CONFETTI[i % CONFETTI.length], borderRadius: i % 3 === 0 ? '50%' : '3px' } });
      layer.append(c);
      const a = (Math.PI * 2 * i) / 18 + Math.random() * 0.35;
      const r = 180 + Math.random() * 240;
      const dx = Math.cos(a) * r;
      const dy = Math.sin(a) * r * 0.7 - 80;
      const spin = (Math.random() - 0.5) * 900;
      const anim = c.animate([
        { transform: 'translate(-50%, -50%) scale(.4) rotate(0deg)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.45 },
        { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy + 260}px)) scale(.9) rotate(${spin}deg)`, opacity: 0 },
      ], { duration: 1500 + Math.random() * 500, delay, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'both' });
      anim.onfinish = () => c.remove();
    }
  }

  function starSvg() {
    const svg = svgIcon('star', 190);
    svg.classList.add('big-star');
    svg.innerHTML = '<path d="M24 2.5l6.5 13.2 14.5 2.1-10.5 10.2 2.5 14.5L24 35.7l-13 6.8 2.5-14.5L3 17.8l14.5-2.1z" fill="#2B78B5" stroke="#1C5283" stroke-width="2" stroke-linejoin="round"/>'
      + '<path d="M24 7l5.3 10.7 11.8 1.7-8.5 8.3 2 11.7L24 33.9l-10.6 5.5 2-11.7-8.5-8.3 11.8-1.7z" fill="#4AA8E8"/>'
      + '<path d="M24 8.5l-4.2 8.6-8.8 1.4" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="2.2" stroke-linecap="round"/>';
    return svg;
  }

  // S6: the coach card and the stroke chip fade under the level-up overlay (a ribbon on their border read as clutter)
  let celebratingT = 0;
  let late = null;            // the star whose light passed while something else took the stage
  function celebrating(more = 0) {
    document.body.classList.add('celebrating');
    clearTimeout(celebratingT);
    celebratingT = setTimeout(() => document.body.classList.remove('celebrating'), CELEBRATING_MS + more);
  }

  ui.panels.on?.('open', () => beat.hold(false, 'level'));    // a sheet answers its buttons at once, light or not
  /** v2: the light over the farm goes first, the star comes when it has passed (render/index.js levelWave). */
  function showLevelUp(ev) {
    const wait = Math.min(1200, view.levelWave?.() ?? 0);
    celebrating(wait);
    if (wait <= 0) return showStar(ev);
    // the light over a big field needs its frames: what else the HUD has to draw (the next goals, the badges) waits for the
    // star; coins and XP do not (QA round 0-11)
    if (ev.bloom && ev.bloom.crops + ev.bloom.trees + ev.bloom.animals > BIG_BLOOM && !ui.panels.top()) {
      beat.hold(true, 'level');
      setTimeout(() => beat.hold(false, 'level'), wait + 300);
    }
    // something took the stage while the light passed (a prize is being unwrapped): the star comes after it
    setTimeout(() => { if (held) late = ev; else showStar(ev); }, wait);
    return wait + STAR_MS;
  }
  function showStar(ev) {
    const level = ev.level;
    // S6 (feel#13): the rewards as icon chips under the level ("+360 🪙  +2 🌰"), flying into their pills a moment later
    const chip = (iconId, text, kind) => h('span.lvl-chip', { dataset: { kind } }, icon(iconId, { size: 26, alt: '' }), h('b', text));
    const chips = [ev.coins ? chip('coins', `+${fmt(ev.coins)}`, 'coins') : null, ev.acorns ? chip('acorns', `+${fmt(ev.acorns)}`, 'acorns') : null,
      ev.goldenSeeds ? chip('golden_seeds', `+${fmt(ev.goldenSeeds)}`, 'seeds') : null].filter(Boolean);
    const sub = h('div.sub', h('span.lvl-farm', t('moments.lvl.farm', { level })), ...chips);
    // the words a screen reader hears stay the sentence they were
    sub.setAttribute('aria-label', [t('moments.lvl.farm', { level }), ev.coins ? tn('moments.lvl.coins', ev.coins) : '',
      ev.acorns ? tn('moments.lvl.acorns', ev.acorns) : '', ev.goldenSeeds ? tn('moments.lvl.seeds', ev.goldenSeeds) : ''].join(''));
    const node = h('div.lvl', { role: 'status', 'aria-label': t('moments.lvl.label', { level }) },
      h('div.rays'), starSvg(), h('div.big-num.outlined', String(level)),
      h('div.word.wood.outlined', t('moments.lvl.word')), sub,
      // what the light finished stands under the star: its card used to lie half under it
      ev.bloom ? h('div.lvl-bloom', svgIcon('flower', 22), h('span', bloomLine(ev.bloom))) : null);
    layer.append(node);
    // one pulse in front of the star; the other four are the view's (fx.js levelUp), drawn in one call
    confettiPulse(120);
    if (chips.length) {
      setTimeout(() => {
        for (const c of chips) {
          const kind = c.dataset.kind;
          const loot = kind === 'coins' ? { coins: ev.coins } : kind === 'acorns' ? { acorns: ev.acorns } : { items: { golden_seeds: ev.goldenSeeds } };
          try { view.fx.play({ e: 'levelLoot', ...loot }, undefined, { by: store.pid, local: true, from: c }); } catch { /* fx not ready */ }
          c.classList.add('flown');
        }
      }, 1100);
    }
    setTimeout(() => { node.classList.add('out'); setTimeout(() => node.remove(), 420); }, 2500);
    // the world part (Bloom ripple, sparkles) belongs to the view
    try { view.fx.play(ev); } catch { /* fx lane may not know this event yet */ }
    const extra = toursAfter;
    toursAfter = [];
    const gift = legacyThings(ev);
    // on a phone the tour card covers the middle of the screen: it waits for the star to leave instead of landing on it
    setTimeout(() => unlockTour([level, ...extra], gift), ui.layout?.is?.('phone') ? 2950 : 1300);
    return STAR_MS;
  }

  /** The per-player unlock tour is "seen" once its banner was shown and closed (GDD §6.2 #17, per-player flags). */
  function markLevelSeen(level) {
    const st = store.state;
    const me = st && st.players[store.pid];
    if (!ACTIONS.markSeen || !me || !me.seen || level <= me.seen.lvl || level > levelFromXp(st.farm.xp)) return;
    S.controller.do('markSeen', { kind: 'level', level });
  }

  const machines = () => store.state?.farm.machines;
  /** Several levels at once (a catch-up, a reconnect): ONE tour card for all of them, newest level first
   * (GDD §6.2 #17 "3 new things — Show me"), never a stack of cards over the field. */
  function unlockTour(levels, gift = []) {
    const ls = [...new Set(levels)].sort((a, b) => b - a);
    if (ls.length <= 1 && !gift.length) { if (ls.length) unlockBanner(ls[0]); return; }
    const things = [...ls.flatMap((l) => newsAt(l, machines())), ...gift];
    // S6: systems arrive through the rules' drip (maybeSystemCard), one at a time, never on the level's card
    const systems = [];
    // a level with no new thing (M1a from level 13) pays a Legacy gift instead (RC-14): the banner says so
    const title = ls.length > 1 ? t('moments.tour.since', { level: ls.at(-1) }) : gift.length && things.length === gift.length
      ? t('moments.tour.gift', { level: ls[0] }) : t('moments.tour.newAt', { level: ls[0] });
    // M2 Legacy levels (L41+) pay from the GDD §4.6 pool; a level with no unlock before that is RC-14's Legacy gift
    const message = gift.length && things.length === gift.length
      ? (legacyRewardAt(ls[0]) ? t('moments.tour.legacy', { n: ls[0] - 40 })
        : t('moments.tour.eveningOne')) : '';
    unlockBanner(ls[0], { things, systems, title, message });
  }

  /** The Legacy gift of a level-up with no live unlock (`levelUp.legacy`, RC-14) as banner things. */
  function legacyThings(ev) {
    const out = [];
    if (ev.acornsGift) out.push({ icon: 'acorns', name: tn('moments.gift.acorns', ev.acornsGift) });
    if (ev.goldenSeeds) out.push({ icon: 'golden_seeds', name: tn('moments.gift.seeds', ev.goldenSeeds) });
    if (ev.legacyHearts) out.push({ icon: 'hearts', name: tn('moments.gift.hearts', ev.legacyHearts) });
    for (const d of ev.legacyDecor ?? []) out.push({ icon: d, name: defOf(d) ? cname(d) : d });
    return out;
  }

  function unlockBanner(level, merged = null) {
    // S6 (ux-first#10): the card lists content only; a level that opens only systems has no card (the drip brings them)
    const things = merged ? merged.things : newsAt(level, machines());
    const systems = [];
    if (!things.length) { markLevelSeen(level); return; }
    // a free piece in the build tray first (the level's new building, S2-01), else the first row a panel can show
    const shown = [...things, ...systems].map((u) => ({ u, target: showMeTarget(u, store.state) }))
      .filter((x) => x.target && (x.target.tray ? typeof ui.showInTray === 'function' : ui.panels.has(x.target.panel)));
    const first = shown.find((x) => x.target.tray) ?? shown[0];
    const showFirst = () => (first.target.tray ? ui.showInTray(first.target.tray) : ui.panels.open(first.target.panel, first.target.args));
    const actions = first ? [{ label: t('moments.showMe'), kind: 'sky', fn: showFirst }] : [];
    // version 2: one new thing is one line on a phone, never a card over a farm in the middle of its first harvest
    const only = things.length === 1 && things[0].id && first ? things[0] : null;
    const sysLive = systems.filter((s) => isLive(CONTENT.features.get(s.id)));
    // the words are functions where they are put together here: a language switch while the card is up re-says them
    const named = (u) => (u.family && u.id ? () => unlockName(u) : u.name);
    ui.banner({
      id: `level-${level}`,
      ribbon: merged ? merged.title : () => t('moments.tour.newAt', { level }),
      message: sysLive.length ? () => t('moments.tour.alsoNew', { list: sysLive.map((u) => unlockName(u)).join(', ') }) : merged?.message || '',
      things: things.slice(0, 8).map((u) => ({ icon: u.icon, name: named(u) })),
      actions,
      ...(only ? { kind: 'new', chip: { mark: () => thingIcon(only, 30), title: () => t('first.new.title', { name: unlockName(only) }),
        more: () => t('first.v2.look'), label: () => t('first.new.label', { name: unlockName(only) }), fn: showFirst } } : {}),
      ttl: 12000,
      onClose: () => markLevelSeen(level),
    });
  }

  // ---- drip-fed system cards (GDD §7.4 F3: at most one new SYSTEM card per ~20 min of play; rules decide which)
  let cardShown = null;
  let quietUntil = 0;
  // a phone has no Shift and no G key: the cards that name one read differently to a touch player (card.touchText in
  // shared/content/features.js when the content grows it; these stand in until then)
  const TOUCH_CARD_TEXT = { uproot: 'moments.touch.uproot', pings: 'moments.touch.pings' };
  // the card's words are content (features[].card: lane C translates them; ctext falls back to English)
  const cardText = (id, card) => {
    const text = ctext('features', id, 'card.text', card.text);
    if (!touchPlayer(S.controller)) return text;
    const touch = card.touchText ? ctext('features', id, 'card.touchText', card.touchText) : TOUCH_CARD_TEXT[id] ? t(TOUCH_CARD_TEXT[id]) : null;
    return touch ?? touchText(text, true);
  };
  // M29: features' 1.0 drip cards carry their words under a catalog prefix (card.key in area 'feat')
  const keyText = (key, touch) => {
    if (touch) { const tt = t(`${key}.touchText`); if (tt && tt !== `${key}.touchText`) return tt; }
    return t(`${key}.text`);
  };
  function maybeSystemCard() {
    const st = store.state;
    // the first evening has one teaching voice: Grandma's coach; system cards wait until it is done or hidden (M29: and
    // never while the coach card is on screen)
    if (!st || cardShown || performance.now() < quietUntil || ui.panels.top() || S.tutorial?.active() || coachVisible()) return;
    let id = null;
    // ui-shell P-09 / features: `now` (the uproot tip only with a fresh crop), `helper` (this farm offers Harvey)
    try { id = nextSystemCard(st, store.pid, { helper: Boolean(S.harness), now: store.now(), coachOver: Boolean(S.tutorial?.over?.()) }); } catch { return; }
    const f = id && CONTENT.features.get(id);
    if (!f || !f.card) return;
    cardShown = id;
    const shownAt = performance.now();
    const key = typeof f.card.key === 'string' ? f.card.key : null;
    const show = cardShowMe(f.card.show, S, id);
    ui.banner({
      id: `card-${id}`, kind: 'card',
      ribbon: () => (key ? t(`${key}.title`) : ctext('features', id, 'card.title', f.card.title)),
      message: () => (key ? keyText(key, touchPlayer(S.controller)) : cardText(id, f.card)), ttl: 25000,
      things: [], actions: [{ label: t('moments.gotIt'), kind: 'go', fn: () => {} },
        ...(show ? [{ label: t('moments.showMe'), kind: 'sky', fn: show }] : [])],
      // version 2's news is a chip whose tap opens the pictures at once; unanswered it stays in the Farm book, and comes
      // once more on the next visit (V2_CHIPS in all)
      ...(id === 'new_2_0' ? { chip: { mark: () => icon('snowflake', { size: 30, alt: '' }), title: () => t('feat.card.new_2_0.title'),
        more: () => t('first.v2.look'), label: () => t('first.v2.label'), fn: show } } : {}),
      onClose: () => {
        cardShown = null;
        quietUntil = performance.now() + 60_000;
        if (id === 'new_2_0' && performance.now() - shownAt > 9000 && !lastV2Chip()) { quietUntil = Infinity; return; }
        if (ACTIONS.markSeen) S.controller.do('markSeen', { kind: 'card', id });
      },
    });
  }
  const cardTimer = setInterval(maybeSystemCard, 15_000);
  cardTimer?.unref?.();                                   // node tests: never keeps the process alive
  // v2 (glitch 4): what the farm unlocked while this farmer was away is news, never an interruption: it came as a card
  // over half the field, after every reconnect, and in landscape its button sat below the screen. Now the Farm book says
  // "New"; the strip at its top opens the page, and closing the page marks it seen. (An absence of ten minutes or more
  // gets the recap, which tells the same news. A level reached while playing keeps its card: that is the moment.)
  let newsTop = 0;                      // the farm's level at the last welcome
  let newsMemo = { key: '', levels: [] };
  /** The levels with something new since this farmer last looked, newest first. */
  function newsLevels() {
    const me = store.state?.players?.[store.pid];
    if (!me?.seen || newsTop <= me.seen.lvl) return [];
    const key = `${store.pid}:${me.seen.lvl}:${newsTop}`;
    if (newsMemo.key !== key) {
      const levels = [];
      for (let l = newsTop; l > me.seen.lvl; l--) if (unlocksFor(l, machines()).things.length) levels.push(l);
      newsMemo = { key, levels };
    }
    return newsMemo.levels;
  }
  const newsTitle = (levels) => (levels.length > 1 ? t('moments.tour.since', { level: levels.at(-1) }) : t('moments.tour.newAt', { level: levels[0] }));
  const newsThings = (levels) => levels.flatMap((l) => unlocksFor(l, machines()).things);
  const thingName = (u) => (u.family && u.id ? unlockName(u) : u.name);
  const thingIcon = (u, size) => (u.icon ? icon(u.icon, { size, alt: '' }) : svgIcon('star', size));
  let newsShown = 0;                    // the newest level on the open page
  // looking at one of version 2's things leaves the others in the Farm book on this device, for a fortnight at most: the
  // first "Show me" closed the list for good (QA r2 S-4). { who, ids: [looked at], at }
  const v2who = () => `${store.pid}:${store.state.players[store.pid]?.joinedAt ?? 0}`;
  const v2left = () => {
    try { const m = JSON.parse(localStorage.getItem('hh.v2look')); return m?.who === v2who() && store.now() - m.at < 14 * 86_400_000 ? m : null; } catch { return null; }
  };
  function v2closed() {
    const { id, of } = S.news.v2look ?? {};
    S.news.v2look = null;
    const was = v2left();
    const ids = [...new Set([...(was?.ids ?? []), id])];
    try {
      if (id && ids.length < of) localStorage.setItem('hh.v2look', JSON.stringify({ who: v2who(), ids, at: was?.at ?? store.now() })); else localStorage.removeItem('hh.v2look');
    } catch { /* no storage: seen is seen */ }
    if (ACTIONS.markSeen && store.state && v2NewsDue(store.state, store.pid)) S.controller.do('markSeen', { kind: 'card', id: 'new_2_0' });
  }
  S.news = {
    levels: newsLevels,
    /** "New in version 2" at the top of the Farm book until this farmer saw it all (its chip may have gone by). */
    v2strip(close) {
      if (!store.state || !(v2NewsDue(store.state, store.pid) || v2left())) return null;
      return h('button.m-news', { type: 'button', on: { click: () => { close(); ui.panels.open('v2'); } } },
        h('span.m-news-ics', { 'aria-hidden': 'true' }, ...['machine_tractor', 'snowflake', 'golden_soil'].map((x) => icon(x, { size: 34, alt: '' }))),
        h('span.m-news-txt', h('b', t('feat.card.new_2_0.title')), h('span', t('first.v2.strip'))));
    },
    /** The strip at the top of the Farm book, or null while there is no news. `close` closes the book. */
    strip(close) {
      const levels = newsLevels();
      if (!levels.length) return null;
      const things = newsThings(levels);
      return h('button.m-news', { type: 'button', 'aria-label': t('v2-life.news.label', { list: things.slice(0, 6).map(thingName).join(', ') }),
        on: { click: () => { close(); ui.panels.open('news'); } } },
      h('span.m-news-ics', { 'aria-hidden': 'true' }, ...things.slice(0, 3).map((u) => thingIcon(u, 34))),
      h('span.m-news-txt', h('b', newsTitle(levels)), h('span', t('v2-life.news.tip'))));
    },
  };
  ui.panels.register?.('news', {
    get title() { return t('v2-life.news.title'); },
    size: 'card',
    modal: true,
    onClose: () => { const l = newsShown; newsShown = 0; if (l) markLevelSeen(l); ui.layout?.renderBadge?.(); },
    mount(body, ctx) {
      const levels = newsLevels();
      newsShown = levels[0] ?? newsShown;
      const cell = (u) => {
        const to = showMeTarget(u, store.state);
        const ok = to && (to.tray ? typeof ui.showInTray === 'function' : ui.panels.has(to.panel));
        const kids = [thingIcon(u, 44), h('span', thingName(u))];
        // a thing with a place is a button to it
        return ok ? h('button.cell', { type: 'button', on: { click: () => { ctx.close(); if (to.tray) ui.showInTray(to.tray); else ui.panels.open(to.panel, to.args); } } }, ...kids)
          : h('div.cell', ...kids);
      };
      body.append(h('div.recap.news', ...levels.map((l) => h('section', h('h3', t('moments.tour.newAt', { level: l })),
        h('div.grid', ...unlocksFor(l, machines()).things.map(cell)))),
      h('div.acts.recap-foot', h('button.btn', { type: 'button', on: { click: () => ctx.close() } }, t('moments.gotIt')))));
    },
  });
  // two pages of ui/v2-news.js: "New in version 2", seen once it was open; and the farm guide (2.1), for everybody: who
  // found it gets no card about it
  const page = (name, title, spec, onClose) => ui.panels.register?.(name, {
    get title() { return t(title); },
    size: 'card',
    modal: true,
    onClose,
    mount(body, ctx) {
      lazyImport('v2-news', () => import('./v2-news.js'), true).then((m) => { if (body.isConnected) m[spec](S).mount(body, ctx); })
        .catch((err) => { if (!importFailed(err)) console.error(name, err); });
      return {};
    },
  });
  page('v2', 'feat.card.new_2_0.title', 'v2Panel', v2closed);
  page('guide', 'feat.card.farm_guide.title', 'guidePanel', () => {
    const seen = store.state?.players?.[store.pid]?.seen;
    if (seen && !seen.cards.farm_guide) S.controller.do('markSeen', { kind: 'card', id: 'farm_guide' });
  });
  function welcomeNews(quiet) {
    if (quiet) quietUntil = performance.now() + 8000;
    const me = store.state?.players?.[store.pid];
    if (!me || !me.seen) return;
    newsTop = levelFromXp(store.state.farm.xp);
    // levels that opened nothing leave nothing to look at
    if (newsTop > me.seen.lvl && !newsLevels().length) setTimeout(() => markLevelSeen(newsTop), 1500);
    ui.layout?.renderBadge?.();
  }
  store.on('welcome', () => welcomeNews(true));
  // QA r4 L4-04: the join's welcome came before this module (main.js resets the store, then ui.init)
  if (store.state) welcomeNews(false);

  function medal(tier) {
    const t = Math.max(0, Math.min(2, (tier | 0) - 1));
    const colours = [['#D98E4A', '#A8622A'], ['#C9D3DD', '#8E9AA6'], ['#F5C542', '#D9931F']][t];
    const svg = svgIcon('ribbon', 64);
    svg.classList.add('medal');
    svg.setAttribute('viewBox', '0 0 48 56');
    svg.innerHTML = '<path d="M14 28l-6 24 8-5 5 8 6-22zM34 28l6 24-8-5-5 8-6-22z" fill="#4A7FE8" stroke="#3E2612" stroke-width="2" stroke-linejoin="round"/>'
      + `<circle cx="24" cy="20" r="16" fill="${colours[0]}" stroke="#3E2612" stroke-width="2.5"/>`
      + `<circle cx="24" cy="20" r="11" fill="none" stroke="${colours[1]}" stroke-width="2.5"/>`
      + '<path d="M24 12.5l2.4 4.8 5.3.8-3.8 3.7.9 5.3-4.8-2.5-4.8 2.5.9-5.3-3.8-3.7 5.3-.8z" fill="#fff" fill-opacity=".85"/>';
    return svg;
  }

  /**
   * A rosette card for a rank, a ribbon or a mastery star. Honours that arrive within 1.5 s of each other merge into
   * ONE card ("3 new ranks: Seed Sower, Weed Puller, Field Hand"): one harvest that crosses three personal levels
   * used to stack three cards down the right edge (QA wave 1 UI-29).
   */
  let last = null;            // { el, at, items: [{ kind, name, title, text, tier }], timer }
  function rosette(title, text, tier, ms = 5000, { kind = 'honour', name = title } = {}) {
    const host = document.getElementById('banners');
    const now = performance.now();
    // its words as functions: a language switch while the card is up says them again (i18n retell)
    const item = { kind, tier, name: told(name), title: told(title), text: told(text) };
    if (last && !last.leaving && (last.waits || (last.el.isConnected && now - last.at < 1500))) {
      last.items.push(item);
      last.at = now;
      paintRosette(last);
      if (last.waits) return;
      clearTimeout(last.timer);
      last.timer = setTimeout(() => leave(last), ms);
      return;
    }
    const el = h('div.rosette', { role: 'status' });
    const cur = { el, at: now, items: [item], timer: 0, leaving: false, waits: true };
    el._relabel = () => paintRosette(cur);
    paintRosette(cur);
    last = cur;
    // a line that is being read stays where it is; the card comes after it (toasts.js, QA r2 S-6)
    const go = () => { cur.waits = false; cur.at = performance.now(); host.prepend(el); cur.timer = setTimeout(() => leave(cur), ms); };
    if (S.toasts?.turn) S.toasts.turn(() => S.toasts.afterLines(go)); else if (S.toasts?.afterLines) S.toasts.afterLines(go); else go();
  }
  function leave(r) {
    if (!r || r.leaving) return;
    r.leaving = true;
    r.el.style.transition = 'opacity 400ms, transform 400ms'; r.el.style.opacity = '0'; r.el.style.transform = 'translateX(40px)';
    setTimeout(() => { r.el.remove(); if (last === r) last = null; S.toasts?.flushBanners?.(); }, 420);
  }
  function paintRosette(r) {
    const its = r.items;
    const top = its.reduce((a, b) => (b.tier > a.tier ? b : a), its[0]);
    if (its.length === 1) {
      r.el.replaceChildren(medal(top.tier), h('div', h('b', top.title()), h('span', top.text())));
      return;
    }
    const kinds = new Set(its.map((x) => x.kind));
    const what = kinds.size > 1 ? 'honours' : { rank: 'ranks', ribbon: 'ribbons', mastery: 'mastery' }[[...kinds][0]] ?? 'honours';
    r.el.replaceChildren(medal(top.tier), h('div', h('b', tn(`moments.rosette.${what}`, its.length)), h('span', [...new Set(its.map((x) => x.name()))].join(', '))));   // two tiers of one ribbon: its name once
  }

  function play(ev) {
    const me = store.pid;
    const players = store.state ? store.state.players : {};
    const actor = ev.by && Object.hasOwn(players, ev.by) ? players[ev.by] : null;
    switch (ev.e) {
      case 'levelUp':
        if (ev.scope === 'player') {
          // S6 (ux-first#20): one level system for a new farm: personal titles keep quiet below farm level PERSONAL_FROM
          if (levelFromXp(store.state?.farm?.xp ?? 0) < PERSONAL_FROM) return 0;
          if (ev.pid === me && ev.title) {
            const title = titleWord(ev.title);
            rosette(t('moments.rank.now', { title }), t('moments.rank.level', { level: ev.level }), 2, 4500, { kind: 'rank', name: title });
          }
          return 0;
        }
        return showLevelUp(ev);
      case 'achievement': {
        const r = CONTENT.ribbons.get(ev.id);
        const mine = !ev.pids || ev.pids.includes(me) || ev.scope !== 'P';
        if (!mine) return 0;
        // a farm of one was told "unlocked together!" at its first harvest (version 2)
        const together = (ev.scope === 'T' || ev.scope === 'F') && Object.keys(players).length > 1;
        const metal = ['bronze', 'silver', 'gold'][Math.max(0, Math.min(2, (ev.tier || 1) - 1))];
        const rname = r ? cname(ev.id, { family: 'ribbons' }) : null;
        rosette(rname ?? t('moments.ribbon.new'), t(together ? `moments.ribbon.${metal}Together` : `moments.ribbon.${metal}Mine`), ev.tier || 1, 5000,
          { kind: 'ribbon', name: rname ?? t('moments.ribbon.a') });
        return 0;
      }
      case 'questDone': {
        const q = CONTENT.quests.get(ev.id);
        ui.banner({
          id: `quest-${ev.id}`, ribbon: t('moments.quest.done'), kind: 'quest',
          chip: { mark: '✓', title: () => (q ? ctext('quests', ev.id, 'title', q.title) : t('moments.quest.done')),
            more: () => t('v2-skin.quest.more'), label: () => t('v2-skin.quest.chip', { title: q ? ctext('quests', ev.id, 'title', q.title) : t('moments.quest.done') }) },
          // the quest's words are content (story.js: lane C translates them through ctext)
          message: () => (q ? (q.done ? questLine(ctext('quests', ev.id, 'title', q.title), ctext('quests', ev.id, 'done', q.done))
            : ctext('quests', ev.id, 'title', q.title)) : t('moments.quest.letter')),
          things: [ev.coins ? { icon: 'coins', name: tn('moments.quest.coins', ev.coins) } : null, ev.xp ? { icon: 'xp', name: t('common.xp', { n: ev.xp }) } : null].filter(Boolean),
          actions: ui.panels.has('journal') ? [{ label: t('moments.quest.read'), kind: 'sky', fn: () => ui.panels.open('journal', { tab: 'story', focus: ev.id }) }] : [],
          ttl: 8000,
        });
        return 0;
      }
      case 'duet':
        ui.banner({ id: `duet-${ev.recipe || ''}`, ribbon: t('moments.duet.title'), kind: 'duet',
          message: t('moments.duet.text'),
          things: ev.recipe ? [{ icon: ev.recipe, name: () => (CONTENT.recipes.get(ev.recipe) ? cname(ev.recipe, { family: 'recipes' }) : ev.recipe) }] : [], ttl: 7000 });
        return 0;
      case 'together': {
        if (ev.kind === 'goldenHour') {
          ui.banner({ id: 'golden', kind: 'golden', ribbon: t('moments.golden.title'),
            message: () => t('moments.golden.text', { d: fmtDuration((ev.until ?? 0) - store.now(), { cut: 's<10' }) }),
            things: [], ttl: 10000 });
          S.hud?.renderBuffs();
          return 0;
        }
        if (ev.kind === 'highFive') {
          ui.toast(t('moments.highFive'), { kind: 'love', ms: 4000 });
          S.hud?.renderBuffs();
          return 0;
        }
        // QA r2 S2-20 (fbp#11): a farmer alone finished the day's together task: the deed, not "together", no hearts
        if (ev.kind === 'task' && Object.keys(players).length < 2) {
          const tpl = ALMANAC.together?.templates?.find((x) => x.id === ev.tpl);
          const n = store.state?.farm?.daily?.together?.qty ?? tpl?.qty ?? 0;
          const key = tpl ? `cheer.task.solo.${tpl.id}` : null;
          ui.toast(() => (key && has(key) && n > 0 ? tn(key, n) : t('cheer.task.solo.any')), { kind: 'ok', ms: 3200 });
          return 0;
        }
        const text = () => (ev.kind === 'combo' ? t('moments.together.combo', { n: ev.at ?? '' }).trim()
          : ev.kind === 'challenge' ? t('moments.together.challenge')
            : ev.kind === 'task' ? t('moments.together.task') : t('moments.together.any'));
        ui.toast(() => `${text()} ♥`, { kind: 'love', ms: 3200 });
        return 0;
      }
      case 'bloomed':
        // the Level-up Bloom: the card here, the sparkle wave over everything that finished belongs to the view
        // version 2: on a phone the first levels say one thing at a time; the sparkle wave shows what is ready
        if (!(ui.layout?.is?.('phone') && levelFromXp(store.state?.farm?.xp ?? 0) <= QUIET_BLOOM)) S.toasts?.bloom?.(bloomCounts(store.state, ev.ids, ev.breed));
        try { view.fx.play(ev); } catch { /* fx lane may not know this event yet */ }
        return 0;
      case 'mastery': {
        const fam = ['crops', 'recipes', 'animals', 'trees'].find((f) => CONTENT[f].get(ev.id));
        const nm = fam ? cname(ev.id, { family: fam }) : ev.id;
        const stars = Math.max(1, Math.min(3, ev.star | 0));
        rosette(t('moments.mastery.title', { name: nm, stars: '★'.repeat(stars) }), t('moments.mastery.text'), ev.star || 1, 5000, { kind: 'mastery', name: `${nm} ★${stars}` });
        return 0;
      }
      default:
        if (actor) void actor;
        return 0;
    }
  }

  /** Level-ups queue (a catch-up after a reconnect may bring several): show the highest, list every unlock. */
  function celebrate(ev) {
    if (!ev || !ev.e) return;
    if (held) { held.push(ev); return; }
    if (ev.e === 'levelUp' && ev.scope !== 'player') {
      queue.push(ev);
      if (showing) return;
      const run = () => {
        if (!queue.length) { showing = null; return; }
        const batch = queue;
        queue = [];
        const top = batch.reduce((a, b) => (b.level > a.level ? b : a));
        const rest = batch.filter((e) => e !== top).map((e) => e.level);
        if (rest.length) toursAfter = rest;
        const coins = batch.reduce((n, e) => n + (e.coins || 0), 0);
        // a Legacy gift (RC-14: `legacy` on a level with no live unlock) adds to the same banner
        const acornsGift = batch.reduce((n, e) => n + (e.legacy?.acorns || 0), 0);
        // RC-14 (M1) pays seeds (5 = one packet); the M2 Legacy pool pays packets (payPrize): count seeds either way
        const goldenSeeds = batch.reduce((n, e) => n + (e.legacy?.goldenSeeds || 0)
          * (legacyRewardAt(e.level) ? (BOOSTS.goldenSeeds?.seeds ?? 5) : 1), 0);
        const legacyHearts = batch.reduce((n, e) => n + (e.legacy?.hearts || 0), 0);
        const legacyDecor = batch.map((e) => e.legacy?.decor).filter(Boolean);
        const acorns = batch.reduce((n, e) => n + (e.acorns || 0), 0) + acornsGift;
        const bloom = batch.map((e) => e.bloom).filter(Boolean).at(-1);
        const ms = play({ ...top, ...(bloom ? { bloom } : {}), coins, acorns, acornsGift, goldenSeeds, legacyHearts, legacyDecor });
        showing = setTimeout(run, ms);
      };
      run();
      return;
    }
    play(ev);
  }

  // v2 (moments): the flight of "Bring it all in" and its tally keep the stage; what was won on the way comes after them
  let held = null;
  function hold(on) {
    if (on) {
      held ??= [];
      for (const n of layer.querySelectorAll('.lvl:not(.out)')) { n.classList.add('out'); setTimeout(() => n.remove(), 420); }
      return;
    }
    const list = held ?? [];
    held = null;
    if (late) { const ev = late; late = null; showStar(ev); }
    for (const ev of list) arrive(ev);
  }

  // v2: what one act wins arrives in one task. A new level has the stage to itself: the light, then the star with what the
  // light finished; ribbons, stars and letters won with it come after the star has gone (three cards used to pile up on it)
  let inbox = [];
  let after = [];
  let afterT = 0;
  function arrive(ev) {
    if (!ev || !ev.e) return;
    if (held) { held.push(ev); return; }
    inbox.push(ev);
    if (inbox.length === 1) queueMicrotask(deliver);
  }
  function deliver() {
    const list = inbox;
    inbox = [];
    const ups = list.filter((ev) => ev.e === 'levelUp' && ev.scope !== 'player');
    if (!ups.length && !showing) { for (const ev of list) celebrate(ev); return; }
    const bloomed = list.find((ev) => ev.e === 'bloomed');
    if (ups.length && bloomed) ups.at(-1).bloom = bloomCounts(store.state, bloomed.ids, bloomed.breed);
    for (const ev of ups) celebrate(ev);
    if (ups.length && bloomed) { try { view.fx.play(bloomed); } catch { /* fx not ready */ } }
    after.push(...list.filter((ev) => !ups.includes(ev) && !(ups.length && ev === bloomed)));
    if (after.length && !afterT) afterT = setInterval(() => {
      if (showing) return;
      clearInterval(afterT); afterT = 0;
      const rest = after; after = [];
      for (const ev of rest) celebrate(ev);
    }, 300);
  }

  return { celebrate, arrive, unlockBanner, hold };
}
