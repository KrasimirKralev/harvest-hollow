// The Machine Shed (version 2, gameplay M3; content MACHINES): four machines bought with coins, three tiers each.
//
// farm.machines = { [id]: { tier: 1..3, by, at, layout? } }   by / at = who bought the last tier and when;
//   layout = { plotId: cropId } the Tractor's remembered field
//
//   buyMachine {id}        the machine, or its next tier (coins; LOCKED under the tier's farm level, CAP at the last one)
//   runMachine {id, crop?, buy?}   one run now:
//       tractor   harvests the ripe plots and plants them again, and plants plots that stand empty. crop: a crop id,
//                 'same' (the default: what was harvested, or what grew there last) or 'layout' (the remembered field)
//       feedcart  tends whole homes (collect + feed); buy: true buys the feed the Barn lacks, like tend { buy }
//       foreman   refill of every workshop in reach
//       shaker    shakes the ripe fruit trees (Pine is chopped with the Axe, as always)
//   refill {ids?}          the Foreman's "Same again": empties the workshops and queues what they made last until their
//                          slots or the goods run out. ids = these workshops (at most his reach; LOCKED beyond it)
//   rememberLayout {}      the Tractor, tier 2 on: what every plot carries now is its layout
//
// A MACHINE CHANGES TAPS, NEVER YIELDS. A run only chooses targets (those that wait longest first, up to the tier's
// reach, anywhere on the farm); the work is done by the farmers' own actions (sweep, tend, collectTray, the
// queueing of craft, harvestTree) in strokes of at most MAX_BATCH, each settled before the next (progress.js
// processEvents), so goods, coins, XP, stars and level-ups are exactly those of the same strokes by hand
// (test/v2-rules.machines.test.js compares the whole farm). Seeds and feed cost what they cost by hand.
//
// The Foreman spares what the farmers set aside (reservedOf): Keep N, goods of orders they pinned or flagged, open
// townsfolk requests and flagged barge crates; he skips what cannot be made. No Demand bonus, luck or perk of his own.
//
// machineView(state, id, ctx, {crop, buy}) is what the panel draws: owned tier, the next one and why it cannot be
// bought, what a run would do now and why the button is grey. Pure; the actions use the same plans.
import {
  MACHINES, machineOf, isLive, defOf, cropOf, animalOf, recipesOf, CONTENT,
} from '../../content/index.js';
import { ERR } from '../../net/protocol.js';
import { V } from '../schema.js';
import { sortedKeys } from '../order.js';
import { objectOf, occupantsOf } from '../grid.js';
import { isReady } from '../time.js';
import { MAX_BATCH, PRICE_SEEN, levelOf, available, keptOf } from '../economy.js';
import { autoOf, claimsOf, floorOf } from '../auto-sale.js';
import { payCode, pay } from './decor.js';
import { sweep, sweepPlots, planHarvest, planPlant, plantable, harvestOf, seedPrice } from './farming.js';
import { planTend, tend } from './animals.js';
import { collectTray, enqueue, inputsFor, planCollect, recipeDef, trayItemOf } from './crafting.js';
import { harvestTree, planTrees, treeHarvestOf } from './trees.js';
import { processEvents } from '../progress.js';

const IDS = MACHINES.map((m) => m.id);
const CROP_WORDS = ['same', 'layout'];
/** What the Foreman may not touch, beside Keep N (claimsOf kinds). */
const RESERVED = new Set(['order', 'folk', 'barge']);

const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/** The farm's machine `id`: { tier, by, at, layout? }, or null. */
export const machineRec = (state, id) => own(state.farm.machines, id) ?? null;

/** The tier row in force (content MACHINES tiers), or null when the farm has not bought machine `id`. */
export function machineTier(state, id) {
  const rec = machineRec(state, id);
  return rec ? machineOf(id).tiers[rec.tier - 1] : null;
}

/** How many of its targets one run works: a number (Infinity = every one), 0 without the machine. */
export function machineReach(state, id) {
  const t = machineTier(state, id);
  return t ? t.reach ?? Infinity : 0;
}

/** Units of `item` the farmers set aside: Keep N or their open wants (RESERVED), whichever is more. */
export const reservedOf = (state, item) => Math.max(keptOf(state, item).n,
  claimsOf(state, item).reduce((t, c) => t + (RESERVED.has(c.k) ? c.n : 0), 0));

const chunks = (ids) => {
  const out = [];
  for (let i = 0; i < ids.length; i += MAX_BATCH) out.push(ids.slice(i, i + MAX_BATCH));
  return out;
};

// ---- buying ---------------------------------------------------------------------------------------------------------

/**
 * The next tier of machine `id` for the panel and the action: { tier, lvl, coins, reach, code } (code: LOCKED under the
 * farm level, NO_COINS, BIG_SPEND never here), or null when it is at its last tier.
 */
export function nextTier(state, id) {
  const d = machineOf(id);
  const at = machineRec(state, id)?.tier ?? 0;
  if (!d || at >= d.tiers.length) return null;
  const row = d.tiers[at];
  const code = levelOf(state) < row.lvl ? ERR.LOCKED : state.farm.wallet.coins < row.coins ? ERR.NO_COINS : null;
  return { tier: at + 1, lvl: row.lvl, coins: row.coins, reach: row.reach, code };
}

export const buyMachine = {
  schema: { id: V.oneOf(...IDS), max: V.opt(PRICE_SEEN) },
  check(state, a, ctx) {
    if (!isLive(machineOf(a.id))) return ERR.LOCKED;
    const n = nextTier(state, a.id);
    if (!n) return ERR.CAP;
    if (n.code === ERR.LOCKED) return ERR.LOCKED;
    return payCode(state, a, ctx, { coins: n.coins, acorns: 0 });
  },
  apply(tx, a, ctx) {
    const n = nextTier(tx.state, a.id);
    pay(tx, ctx, { coins: n.coins, acorns: 0 }, `machine:${a.id}`, a.id);
    const layout = machineRec(tx.state, a.id)?.layout;
    tx.set(['farm', 'machines', a.id], { tier: n.tier, by: ctx.pid, at: ctx.now, ...(layout ? { layout } : {}) });
    tx.emit({ e: 'machineBought', id: a.id, tier: n.tier, by: ctx.pid, coins: n.coins });
  },
};

// ---- the Tractor --------------------------------------------------------------------------------------------------

const isPlot = (o) => Boolean(o) && defOf(o.def)?.kind === 'plot';
const byWait = (at) => (x, y) => at.get(x) - at.get(y) || (x < y ? -1 : 1);

/** What the Tractor plants on plot `id` under `crop` ('same' | 'layout' | a crop id), or null. */
function cropFor(state, id, crop) {
  if (crop !== 'same' && crop !== 'layout') return crop;
  const o = state.farm.objects[id];
  const same = o.crop?.def ?? o.last ?? null;
  return crop === 'layout' ? own(machineRec(state, 'tractor')?.layout, id) ?? same : same;
}

/** Why `crop` cannot be planted at all now (LOCKED), or null. */
const cropCode = (state, id) => (cropOf(id) && plantable(state, cropOf(id)) ? null : ERR.LOCKED);

/**
 * The Tractor's run: { harvest: [ids], plant: [[crop, ids]], n, idle, code }. idle = empty plots `crop` says nothing
 * about (nothing grew there since version 2 began: a farm's first run of "the same" cannot know). Ripe plots first (ripe the longest first), then
 * empty ones (by id), `reach` plots in all.
 */
function planTractor(state, a, ctx, reach) {
  const crop = a.crop ?? 'same';
  const no = (code) => ({ harvest: [], plant: [], n: 0, idle: 0, code });
  if (crop === 'layout' && !machineRec(state, 'tractor')?.layout) return no(ERR.EMPTY);
  if (!CROP_WORDS.includes(crop) && cropCode(state, crop)) return no(ERR.LOCKED);
  const at = new Map();
  const empty = [];
  let growing = false;
  let idle = 0;
  let plots = 0;
  for (const id of sortedKeys(state.farm.objects)) {
    const o = state.farm.objects[id];
    if (!isPlot(o)) continue;
    plots++;
    if (!o.crop) {
      const c = cropFor(state, id, crop);
      if (c && !cropCode(state, c)) empty.push(id); else if (!c) idle++;
    } else if (o.crop.giant === undefined && isReady(o.crop, ctx.now, ctx.grace)) at.set(id, o.crop.readyAt);
    else growing = true;
  }
  const plan = planHarvest(state, { ids: [...at.keys()].sort(byWait(at)) }, ctx);
  const ripe = plan.ok.slice(0, reach);
  const groups = new Map();
  for (const id of [...ripe, ...empty.slice(0, Math.max(0, reach - ripe.length))]) {
    const c = cropFor(state, id, crop);
    if (!c || cropCode(state, c)) continue;
    if (groups.has(c)) groups.get(c).push(id); else groups.set(c, [id]);
  }
  const rows = [...groups];
  const n = new Set([...ripe, ...rows.flatMap(([, ids]) => ids)]).size;
  // an empty field the coins do not reach: say so instead of doing nothing
  const code = ripe.length ? null : rows.length ? rows.every(([c, ids]) => planPlant(state, { ids, crop: c }, ctx).code)
    ? ERR.NO_COINS : null : plan.code ?? (growing ? ERR.NOT_READY : plots ? ERR.EMPTY : ERR.NOT_FOUND);
  return { harvest: ripe, plant: rows, n, idle, code };
}

/** One pull of the Tractor over the field: a `sweep` without its closing event (the run has its own). */
const PULL = { check: sweep.check, apply: sweepPlots };

/**
 * In pulls, as a finger does it: every plot is planted in the stroke that harvests it, so the level-up of that stroke
 * finishes the new crop too (owner rule: a level-up finishes everything growing). Harvesting the whole field first and
 * planting after the star left it green, where a swipe left it ripe (QA v2 r1 O-5).
 */
function runTractor(tx, a, ctx, reach) {
  const p = planTractor(tx.state, a, ctx, reach);
  const crop = a.crop ?? 'same';
  const pulls = new Map();                               // the crop of a pull -> its plots, in the run's order
  for (const id of new Set([...p.harvest, ...p.plant.flatMap(([, ids]) => ids)])) {
    const c = crop === 'layout' ? cropFor(tx.state, id, crop) : crop;
    if (pulls.has(c)) pulls.get(c).push(id); else pulls.set(c, [id]);
  }
  let planted = 0;
  for (const [c, all] of pulls) for (const ids of chunks(all)) planted += step(tx, ctx, PULL, { ids, crop: c }, 'planted');
  const want = p.plant.reduce((n, [, ids]) => n + ids.length, 0);
  return { n: p.n, harvested: p.harvest.length, planted, ...(planted < want ? { short: true } : {}) };
}

/** What a run would do, for the panel: harvest / plant rows by crop, and the coins the seeds cost. */
function tractorPreview(state, a, ctx, reach) {
  const p = planTractor(state, a, ctx, reach);
  const rows = new Map();
  for (const id of p.harvest) {
    const h = harvestOf(state, id, ctx);
    const r = rows.get(h.crop) ?? { crop: h.crop, plots: 0, units: 0 };
    r.plots++;
    r.units += h.qty;
    rows.set(h.crop, r);
  }
  let coins = 0;
  const plantRows = p.plant.map(([crop, ids]) => {
    const packets = Math.min(state.farm.seeds[crop] ?? 0, ids.length);
    const cost = seedPrice(state, cropOf(crop), ctx.pid) * (ids.length - packets);
    coins += cost;
    return { crop, plots: ids.length, packets, coins: cost };
  });
  return { code: p.code, n: p.n, idle: p.idle, ids: [...new Set([...p.harvest, ...p.plant.flatMap(([, ids]) => ids)])],
    harvest: [...rows.values()], plant: plantRows, coins };
}

export const rememberLayout = {
  schema: {},
  check(state) {
    const rec = machineRec(state, 'tractor');
    if (!rec || rec.tier < machineOf('tractor').layoutTier) return ERR.LOCKED;
    const now = layoutNow(state);
    if (!Object.keys(now).length) return ERR.EMPTY;
    return JSON.stringify(now) === JSON.stringify(sorted(rec.layout ?? {})) ? ERR.ALREADY_DONE : null;
  },
  apply(tx, a, ctx) {
    const layout = layoutNow(tx.state);
    tx.set(['farm', 'machines', 'tractor', 'layout'], layout);
    tx.emit({ e: 'layoutRemembered', n: Object.keys(layout).length, by: ctx.pid });
  },
};

const sorted = (o) => Object.fromEntries(sortedKeys(o).map((k) => [k, o[k]]));

/** What every plot carries now ({ plotId: cropId }, sorted): its crop, or what was harvested there last. Pure. */
export function layoutNow(state) {
  const out = {};
  for (const id of sortedKeys(state.farm.objects)) {
    const o = state.farm.objects[id];
    const c = isPlot(o) ? o.crop?.def ?? o.last : undefined;
    if (c) out[id] = c;
  }
  return out;
}

// ---- the Feed Cart ------------------------------------------------------------------------------------------------

/** Homes with animals, the ones that wait longest first (hungry before ripe, then the earliest product; ties by id). */
function homesByWait(state, ctx) {
  const at = new Map();
  for (const id of sortedKeys(state.farm.objects)) {
    if (defOf(state.farm.objects[id].def)?.kind !== 'home') continue;
    for (const x of occupantsOf(state, id)) {
      const o = state.farm.objects[x];
      if (ctx.now < o.adultAt) continue;
      const w = o.readyAt === null ? 0 : isReady(o, ctx.now, ctx.grace) ? o.readyAt : Infinity;
      at.set(id, Math.min(at.get(id) ?? Infinity, w));
    }
  }
  return [...at.keys()].filter((id) => at.get(id) !== Infinity).sort(byWait(at));
}

/** The homes of a run, and why it cannot run: { homes, plan, code }. */
function planCart(state, a, ctx, reach) {
  const all = homesByWait(state, ctx);
  if (!all.length) {
    const any = Object.values(state.farm.objects).some((o) => animalOf(o.def));
    return { homes: [], plan: null, code: any ? ERR.NOT_READY : ERR.NOT_FOUND };
  }
  const buy = a.buy === true ? { buy: true } : {};
  // which homes he can work at all (feed under Keep N counts: the run asks RESERVED for it, like a stroke by hand)
  const wide = planTend(state, { ids: all, ...buy, confirm: [ERR.RESERVED] }, ctx, 'both');
  const can = new Set(wide.ok.map((id) => state.farm.objects[id].home));
  const homes = all.filter((id) => can.has(id)).slice(0, reach);
  if (!homes.length) return { homes: [], plan: { ...wide, ok: [] }, code: wide.code };
  const args = { ids: homes, ...buy, ...(a.confirm ? { confirm: a.confirm } : {}) };
  return { homes, plan: planTend(state, args, ctx, 'both'), args, code: tend.check(state, args, ctx) };
}

function runCart(tx, a, ctx, reach) {
  const { homes, args } = planCart(tx.state, a, ctx, reach);
  const from = tx.events.length;
  for (const ids of chunks(homes)) step(tx, ctx, tend, { ...args, ids });
  const evs = tx.events.slice(from);
  return { n: homes.length, collected: evs.filter((e) => e.e === 'collected').length,
    fed: evs.filter((e) => e.e === 'fed').length };
}

function cartPreview(state, a, ctx, reach) {
  const p = planCart(state, a, ctx, reach);
  const rows = p.plan ? p.plan.ok.map((id) => p.plan.how[id]) : [];
  return { code: p.code, n: p.homes.length, ids: p.homes, collect: rows.filter((h) => h.collect).length,
    feed: rows.filter((h) => h.feed).length, own: p.plan?.own ?? {}, buy: p.plan?.buy ?? {}, short: p.plan?.short ?? {},
    coins: p.plan?.coins ?? 0 };
}

// ---- the Foreman --------------------------------------------------------------------------------------------------

const isWorkshop = (o) => Boolean(o) && defOf(o.def)?.kind === 'building' && Array.isArray(o.queue);

/**
 * What "Same again" makes in workshop `o`: what was queued there last. A farm from before version 2 never noted it: then
 * the last item of its queue, else the recipe of this workshop the farm has made most, else (Feed Mill) the feed most of
 * its animals eat. null = nothing was ever made here.
 */
export function lastMade(state, o) {
  if (o.last !== undefined) return o.last;
  if (o.queue.length) return o.queue.at(-1).r;
  const made = recipesOf(o.def).map((r) => [r.id, own(state.farm.mastery, r.id) ?? 0]).filter(([, n]) => n > 0)
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  if (made.length) return made[0][0];
  const eaten = new Map();
  for (const x of Object.values(state.farm.objects)) {
    const d = animalOf(x.def);
    if (d?.feed && CONTENT.feeds.get(d.feed)?.building === o.def) eaten.set(d.feed, (eaten.get(d.feed) ?? 0) + d.feedQty);
  }
  return [...eaten].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))[0]?.[0] ?? null;
}

/**
 * The Foreman's run over `ids` (or the workshops that wait longest, up to `reach`): { rows, jobs, code }.
 *   rows  [{ id, def, tray (finished items), compost, recipe | null, free (slots after emptying), queue, why }], the
 *         workshops he works, then those he skips; why nothing (more) is queued: null (all slots filled) | 'goods'
 *         (missing or reserved) | 'full' (no free slot) | 'none' (nothing was ever made here) | 'locked'
 *   jobs  [[workshopId, recipeId]] the queueing, one round of one item each after another, so no workshop takes all the
 *         milk
 * The goods are followed in a scratch copy (trays in, the items' own sale rules, inputs out), so the preview says what
 * the run will do.
 */
function planForeman(state, a, ctx, reach) {
  const objs = state.farm.objects;
  const no = (code) => ({ rows: [], jobs: [], code });
  const named = a.ids !== undefined;
  if (named && a.ids.some((id) => !isWorkshop(objectOf(state, id)))) return no(ERR.NOT_FOUND);
  if (named && a.ids.length > reach) return no(ERR.LOCKED);
  const at = new Map();
  for (const id of named ? a.ids : sortedKeys(objs)) {
    const o = objs[id];
    if (!isWorkshop(o)) continue;
    const q = o.queue[0];
    // idle first, then the tray that waits longest, then the busy ones by when they are done
    at.set(id, !q ? 0 : isReady({ readyAt: q.e }, ctx.now, ctx.grace) ? q.e : o.queue.at(-1).e);
  }
  if (!at.size) return no(ERR.NOT_FOUND);
  const goods = new Map();
  const floors = new Map();
  const have = (item) => goods.get(item) ?? available(state, item);
  const spare = (_s, item) => {
    if (!floors.has(item)) floors.set(item, reservedOf(state, item));
    return Math.max(0, have(item) - floors.get(item));
  };
  const take = (inputs) => { for (const k of Object.keys(inputs)) goods.set(k, have(k) - inputs[k]); };
  const recipeFor = (o) => {
    const r = recipeDef(lastMade(state, o) ?? '');
    if (!r || r.building !== o.def) return { r: null, why: 'none' };
    return r.retired || levelOf(state) < r.unlock ? { r: null, why: 'locked' } : { r, why: null };
  };
  const order = [...at.keys()].sort(byWait(at));
  const rows = [];
  const skipped = [];
  let barn = false;                                      // a finished tray the Barn has no room for
  for (const id of order) {
    const o = objs[id];
    const tray = planCollect(state, { id }, ctx);
    const c = tray.how[id] ?? { n: 0, compost: 0 };
    if (tray.code === ERR.STORAGE_FULL) barn = true;
    const { r, why } = recipeFor(o);
    const row = { id, def: o.def, tray: c.n, compost: c.compost, recipe: r?.id ?? lastMade(state, o), free: o.slots - o.queue.length + c.n,
      queue: 0, why };
    const works = c.n > 0 || c.compost > 0 || (r && row.free > 0 && inputsFor(state, r, { spare }));
    if (!works) { row.why ??= row.free > 0 ? 'goods' : 'full'; skipped.push(row); continue; }
    if (rows.length >= reach) { skipped.push(row); continue; }
    rows.push(row);
    for (let i = 0; i < c.n; i++) {
      const t = trayItemOf(state, o, o.queue[i], o.made + i, ctx, id);
      goods.set(t.item, have(t.item) + t.qty);
    }
    if (c.compost > 0) goods.set('compost', have('compost') + c.compost);
  }
  // a good with a "keep N, sell the rest" rule is sold down when the trays are emptied
  for (const [item, n] of goods) {
    const rule = autoOf(state, item);
    if (rule) goods.set(item, Math.min(n, floorOf(state, item, rule.n)));
  }
  const jobs = [];
  for (let more = true; more;) {
    more = false;
    for (const row of rows) {
      if (row.why) continue;
      if (row.queue >= row.free) { if (row.free <= 0) row.why = 'full'; continue; }
      const inputs = inputsFor(state, recipeDef(row.recipe), { spare });
      if (!inputs) { row.why = 'goods'; continue; }
      take(inputs);
      jobs.push([row.id, row.recipe]);
      row.queue++;
      more = true;
    }
  }
  const code = rows.length ? null : barn ? ERR.STORAGE_FULL : skipped.some((r) => r.why === 'goods') ? ERR.NO_ITEMS
    : skipped.some((r) => r.why === 'full') ? ERR.QUEUE_FULL : ERR.EMPTY;
  return { rows: [...rows, ...skipped], n: rows.length, jobs, code };
}

function runForeman(tx, a, ctx, reach) {
  const p = planForeman(tx.state, a, ctx, reach);
  const work = p.rows.slice(0, p.n);
  const trays = work.filter((r) => r.tray > 0 || r.compost > 0).map((r) => r.id);
  for (const ids of chunks(trays)) step(tx, ctx, collectTray, { ids });
  const spare = (state, item) => Math.max(0, available(state, item) - reservedOf(state, item));
  let queued = 0;
  for (const [id, recipe] of p.jobs) {
    const r = recipeDef(recipe);
    const o = tx.state.farm.objects[id];
    if (o.queue.length >= o.slots || !inputsFor(tx.state, r, { spare })) continue;
    enqueue(tx, ctx, id, r, { slow: r.duet === true, spare });
    queued++;
  }
  if (queued) processEvents(tx, ctx);
  return { n: p.n, trays: trays.length, queued };
}

function foremanPreview(state, a, ctx, reach) {
  const p = planForeman(state, a, ctx, reach);
  return { code: p.code, n: p.n ?? 0, ids: p.rows.slice(0, p.n ?? 0).map((r) => r.id), rows: p.rows, queue: p.jobs.length,
    trays: p.rows.slice(0, p.n ?? 0).reduce((t, r) => t + r.tray, 0), coins: 0 };
}

export const refill = {
  schema: { ids: V.opt(V.list(V.objId, MAX_BATCH)) },
  check(state, a, ctx) {
    const reach = machineReach(state, 'foreman');
    return reach ? planForeman(state, a, ctx, reach).code : ERR.LOCKED;
  },
  apply(tx, a, ctx) {
    const r = runForeman(tx, a, ctx, machineReach(tx.state, 'foreman'));
    tx.emit({ e: 'machineRun', id: 'foreman', by: ctx.pid, ...r });
  },
};

// ---- the Tree Shaker ----------------------------------------------------------------------------------------------

function planShaker(state, a, ctx, reach) {
  const at = new Map();
  let trees = 0;
  for (const id of sortedKeys(state.farm.objects)) {
    const o = state.farm.objects[id];
    const d = defOf(o.def);
    if (d?.kind !== 'tree' || d.tool === 'axe') continue;
    trees++;
    if (isReady(o, ctx.now, ctx.grace)) at.set(id, o.readyAt);
  }
  if (!at.size) return { ids: [], code: trees ? ERR.NOT_READY : ERR.NOT_FOUND };
  const p = planTrees(state, { ids: [...at.keys()].sort(byWait(at)) }, ctx);
  return { ids: p.ok.slice(0, reach), code: p.code };
}

function runShaker(tx, a, ctx, reach) {
  const { ids } = planShaker(tx.state, a, ctx, reach);
  for (const c of chunks(ids)) step(tx, ctx, harvestTree, { ids: c });
  return { n: ids.length, harvested: ids.length };
}

function shakerPreview(state, a, ctx, reach) {
  const p = planShaker(state, a, ctx, reach);
  const rows = new Map();
  for (const id of p.ids) {
    const h = treeHarvestOf(state, id, ctx);
    const r = rows.get(h.item) ?? { item: h.item, trees: 0, units: 0 };
    r.trees++;
    r.units += h.qty;
    rows.set(h.item, r);
  }
  return { code: p.code, n: p.ids.length, ids: p.ids, fruit: [...rows.values()], coins: 0 };
}

// ---- running ----------------------------------------------------------------------------------------------------------

/**
 * One stroke of a run: the farmers' own action with these ids, settled at once (header). A stroke the farm cannot take
 * any more (no coins left for seeds) is left out. Returns how many targets it worked (events named `count`).
 */
function step(tx, ctx, action, args, count = null) {
  if (action.check(tx.state, args, ctx) !== null) return 0;
  const from = tx.events.length;
  action.apply(tx, args, ctx);
  const n = count ? tx.events.slice(from).filter((e) => e.e === count).length : args.ids.length;
  processEvents(tx, ctx);
  return n;
}

const RUN = {
  tractor: { plan: planTractor, run: runTractor, preview: tractorPreview },
  feedcart: { plan: planCart, run: runCart, preview: cartPreview },
  foreman: { plan: (s, a, ctx, reach) => planForeman(s, {}, ctx, reach), run: (tx, a, ctx, reach) => runForeman(tx, {}, ctx, reach),
    preview: (s, a, ctx, reach) => foremanPreview(s, {}, ctx, reach) },
  shaker: { plan: planShaker, run: runShaker, preview: shakerPreview },
};

export const runMachine = {
  schema: { id: V.oneOf(...IDS), crop: V.opt(V.text(32)), buy: V.opt(V.bool) },
  check(state, a, ctx) {
    const reach = machineReach(state, a.id);
    if (!reach) return ERR.LOCKED;
    if (a.crop !== undefined && (a.id !== 'tractor' || !(CROP_WORDS.includes(a.crop) || cropOf(a.crop)))) return ERR.BAD_ARGS;
    if (a.crop === 'layout' && machineRec(state, 'tractor').tier < machineOf('tractor').layoutTier) return ERR.LOCKED;
    if (a.buy !== undefined && a.id !== 'feedcart') return ERR.BAD_ARGS;
    return RUN[a.id].plan(state, a, ctx, reach).code;
  },
  apply(tx, a, ctx) {
    const r = RUN[a.id].run(tx, a, ctx, machineReach(tx.state, a.id));
    tx.emit({ e: 'machineRun', id: a.id, by: ctx.pid, ...r });
  },
};

// ---- for the panels -----------------------------------------------------------------------------------------------------

/**
 * Everything the Machine Shed draws for machine `id` (pure):
 *   { id, name, works, tier (0 = not bought), tiers, by, at, reach (null = every one), next (nextTier) | null,
 *     layout: { can, plots, stale } | undefined, run | null }
 * run (null before it is bought) = what a run does now: { code (why the button is grey, null = go), n, ids, coins } and
 *   tractor { harvest: [{crop, plots, units}], plant: [{crop, plots, packets, coins}], idle (planTractor) }, feedcart { collect, feed, own,
 *   buy, short }, foreman { rows (planForeman), trays, queue }, shaker { fruit: [{item, trees, units}] }
 * `opts` = the run's own arguments ({ crop, buy }).
 */
export function machineView(state, id, ctx, opts = {}) {
  const d = machineOf(id);
  const rec = machineRec(state, id);
  const reach = machineReach(state, id);
  const out = { id, name: d.name, works: d.works, tier: rec?.tier ?? 0, tiers: d.tiers.length, by: rec?.by ?? null,
    at: rec?.at ?? null, reach: rec ? machineTier(state, id).reach : 0, next: nextTier(state, id), run: null };
  if (d.layoutTier) {
    const now = layoutNow(state);
    out.layout = { can: out.tier >= d.layoutTier, tier: d.layoutTier, plots: Object.keys(rec?.layout ?? {}).length,
      stale: rec?.layout !== undefined && JSON.stringify(sorted(rec.layout)) !== JSON.stringify(now) };
  }
  if (rec) out.run = RUN[id].preview(state, opts, ctx, reach);
  return out;
}

/** What "Same again" would do in workshop `id` now (its card): a planForeman row plus `code`; LOCKED without a Foreman. */
export function refillView(state, id, ctx) {
  const o = objectOf(state, id);
  if (!isWorkshop(o)) return null;
  const p = planForeman(state, { ids: [id] }, ctx, Infinity);
  return { ...p.rows[0], code: machineReach(state, 'foreman') ? p.code : ERR.LOCKED };
}

/** Every machine of the shed in table order. */
export const shedView = (state, ctx) => MACHINES.filter(isLive).map((d) => machineView(state, d.id, ctx));
