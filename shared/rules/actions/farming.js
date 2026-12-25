// Crop actions (GDD §3.1 rules, §3.7 tools, §9 #1-#4, #10, #31, #41, #49): plant, water (+ partner tend), compost,
// fertilize (wave 4), enrichSoil (version 2), harvest, uproot and Grandma's seed basket. Every stroke action takes `id`
// (one click) or `ids` (a drag, in stroke order) and applies to every target that passes (economy.planBatch). `sweep`
// (version 2) is a harvest and a planting in one pull over the field. Placing, moving and removing plots is generic
// (actions/decor.js). Owned by rules-economy.
//
// Crop record: { def, plantedAt, readyAt, by, cycle, cut, paid?, packet?, golden?, season?, water?, tend? }
//   cut     basis points of the base grow time already taken off (season, mastery ★2, Golden Hour, water, tend);
//           every further cut honours the 50 % floor through extraCutMs (GDD §4.8)
//   paid    seed coins (refunded by an Uproot inside the undo window); packet/golden: what was used instead / too
//   water   who watered ('sys' = a Sprinkler at planting); tend: the partner who added the partner tend
import { cropOf, defOf, itemOf, live, liveAt, isLive, derivedVersion, GROWTH, COOP, SAFETY, BOOSTS } from '../../content/index.js';
import { ERR, SOFT } from '../../net/protocol.js';
import { V, confirmed } from '../schema.js';
import { objectOf } from '../grid.js';
import { GRID_VERSION, hide } from '../grid-cache.js';
import { isReady, rainingAt, weatherAt, hourIndex, HOUR_MS } from '../time.js';
import { sortedKeys } from '../order.js';
import { dayIndex } from '../calendar.js';
import {
  spend, refund, intake, consume, available, mulBp, levelOf, starsOf,
  masteryEffects, startCutBp, cutMs, extraCutMs, inSeason, planBatch, whyNone, targetsOf, oneTarget, MAX_BATCH, proofDeed,
  collectionPerk, useReceipts, playerPerk, isBigSpend, PRICE_SEEN, ERR_PRICE,
} from '../economy.js';
import { strokeRoom, autoSell } from '../auto-sale.js';
import { firstStepMs } from '../first-steps.js';
import { ribbonOf, ribbonUnits } from '../prized.js';
import { rainbowBp, ladybugBp } from '../powerups.js';
import { formGiants, giantAnchorOf, syncGiant } from './giant.js';
import { pollinated } from './animals.js';
import { restoreDeed } from './restoration.js';
import { upgradeBonus } from '../upgrades.js';

export { plotPrice } from '../../content/index.js';

const STROKE = { id: V.opt(V.objId), ids: V.opt(V.list(V.objId, MAX_BATCH)) };
const isPlot = (o) => Boolean(o) && defOf(o.def)?.kind === 'plot';
const isTree = (o) => Boolean(o) && defOf(o.def)?.kind === 'tree';

// ---- effects of nearby objects (GDD §2.4, §3.8: radius in tiles, Chebyshev; effects never stack) --------------

const rectDist = (a, b) => Math.max(0, a.x - (b.x + b.w - 1), b.x - (a.x + a.w - 1), a.z - (b.z + b.d - 1),
  b.z - (a.z + a.d - 1));
const rectOf = (o, def) => {
  const [w, d] = o.rot % 2 ? [def.size[1], def.size[0]] : def.size;
  return { x: o.x, z: o.z, w, d };
};
/** The widest effect radius of any live decor: no effect ever reaches further. */
const MAX_EFFECT_R = Math.max(0, ...live('decor').flatMap((d) => Object.values(d.effect ?? {})
  .map((e) => (e && Number.isSafeInteger(e.radius) ? e.radius : 0))));

const EFFECTS = Symbol('hh.effects');
/**
 * The farm's decor with a radius effect, by effect key: { bonus: [id], water: [id], ... } (v2, S1). Kept per GRID_VERSION
 * (a write that moves, adds or removes an object, or changes its def) and per mod overlay: a drag across 40 plots reads
 * it 200 times, and scanning the 81 tiles round every plot was the costliest thing in the stroke.
 */
function effectDecor(state, key) {
  const v = state[GRID_VERSION] ?? 0;
  const objs = state.farm.objects;
  const cv = derivedVersion();
  let c = state[EFFECTS];
  if (!c || c.v !== v || c.objs !== objs || c.cv !== cv) {
    c = { v, objs, cv, by: new Map() };
    for (const id of Object.keys(objs)) {
      const o = objs[id];
      const def = defOf(o.def);
      if (!def || !def.effect || def.layer === 'none' || !Number.isFinite(o.x)) continue;
      for (const k of Object.keys(def.effect)) {
        const e = def.effect[k];
        if (!e || !Number.isSafeInteger(e.radius)) continue;
        if (c.by.has(k)) c.by.get(k).push(id); else c.by.set(k, [id]);
      }
    }
    hide(state, EFFECTS, c);
  }
  return c.by.get(key) ?? NONE;
}
const NONE = Object.freeze([]);

/**
 * The strongest `effect[key]` of a decor within its own radius of object `o` (null when none). `pick(effect)`
 * returns { radius, value } or null for decor that does not apply. Never stacks: the best single value wins (ties: the
 * lowest id, whatever the order they are read in).
 */
export function effectNear(state, o, key, pick, used = null) {
  const near = effectDecor(state, key);
  if (!near.length) return null;
  const me = rectOf(o, defOf(o.def));
  let best = null;
  let bestId = null;
  for (const id of near) {
    const other = state.farm.objects[id];
    const od = defOf(other.def);
    const eff = od && od.effect && od.effect[key];
    const p = eff ? pick(eff) : null;
    if (!p || rectDist(me, rectOf(other, od)) > Math.min(p.radius, MAX_EFFECT_R)) continue;
    if (best === null || p.value > best || (p.value === best && id < bestId)) { best = p.value; bestId = id; }
  }
  if (used && bestId !== null && best) used.add(bestId);      // the decor whose effect applies (RC-08 receipts)
  return best;
}

/** Bonus-unit chance (bp) a Scarecrow / Bird Bath gives object `o` (target 'crops' | 'trees'), 0 when none. */
export const bonusBpNear = (state, o, target, used = null) => effectNear(state, o, 'bonus',
  (e) => (e.target === target ? { radius: e.radius, value: e.bp } : null), used) ?? 0;

/** True when a Sprinkler covers plot `o` (it waters crops at the moment they are planted). */
export const sprinklerNear = (state, o, used = null) => effectNear(state, o, 'water',
  (e) => ({ radius: e.radius, value: 1 }), used) !== null;

/**
 * The Growth Totem's cut (wave 4b relic, decor effect `grow`): basis points of the base grow time a crop planted within
 * its radius saves (inside GROWTH.timeFloorBp with every other cut), 0 when none. Never stacks (the best one counts).
 */
export const growBpNear = (state, o, used = null) => effectNear(state, o, 'grow',
  (e) => ({ radius: e.radius, value: e.bp }), used) ?? 0;

/**
 * True when plot `o` counts as in season whatever the calendar says: a Greenhouse plot (Old Greenhouse, GDD §5.9)
 * or a plot within a Cold Frame's radius (§3.8).
 */
export const alwaysInSeason = (state, o, used = null) => o.gh !== undefined
  || effectNear(state, o, 'inSeason', (e) => ({ radius: e.radius, value: 1 }), used) !== null;

// ---- plant ----------------------------------------------------------------------------------------------------

/**
 * The seed price of a crop now: Heirloom Seeds (a collection set, GDD §5.5) take 3 % off and the buyer's Grower perk
 * 10 % (M2; `pid` = the planting player), never below 1.
 */
export function seedPrice(state, crop, pid = null) {
  const bp = collectionPerk(state, 'seedBp') + (pid ? playerPerk(state, pid, 'grower', 'seedBp') : 0);
  return bp > 0 ? Math.max(1, crop.seed - mulBp(crop.seed, bp)) : crop.seed;
}

/**
 * The time cut (bp) a crop planted now on `plot` starts with, and why: the farm-wide start cut (`c.baseCut`: mastery ★2,
 * Golden Hour, recipes and animals), in season (`c.natural`, or forced by a Greenhouse / Cold Frame), watered (rain, a
 * Sprinkler or a crate's Rainbow Watering Can, crops of 30 minutes or more), a Growth Totem nearby and the Rainbow
 * Watering Can's own cut (`c.rainbow`, release 1.0). `used` collects the decor whose effect applies (the
 * stroke's receipts). The one sum `plant` writes and `plantPreview` shows (QA r1 F-02: a clock from the base grow time
 * was 1-4 h late).
 */
function plotCut(state, crop, plot, c, used = null) {
  const forced = !c.natural && alwaysInSeason(state, plot, used);
  const season = c.natural || forced;
  // the Rainbow Watering Can (1.0) waters like the rain: no Sprinkler's receipt is used while it does
  const sprinkled = crop.growMs >= GROWTH.water.minCropMs
    && (c.raining || c.rainbow > 0 || sprinklerNear(state, plot, used));
  const cut = c.baseCut + (season ? GROWTH.season.timeBp : 0) + (sprinkled ? GROWTH.water.cropBp : 0)
    + growBpNear(state, plot, used)                    // a Growth Totem nearby (wave 4b): faster from the start
    + c.rainbow;
  return { cut, season, forced, sprinkled };
}

/** The farm-wide part of a planting's cut at `now` (plotCut's `c`). */
const plantStart = (state, cropId, now) => ({
  natural: inSeason(state, cropId, now),
  baseCut: startCutBp(state, cropId, now),
  raining: rainingAt(state.meta.farmSeed, now, state.meta.createdAt),   // watered (GDD §5.10)
  rainbow: rainbowBp(state, now),                      // a crate's Rainbow Watering Can (1.0): watered and faster
});

/**
 * What planting `cropId` now would do (release 1.0 D3, QA r1 F-02): `price` = the seed coins one plot costs this farmer
 * (`seedPrice`, what `crop.paid` records), `readyAt` = when the LAST of the plots is ripe (`at` = a plot id or a list of
 * plot ids; none = the farm-wide cut, without a plot's own Sprinkler, Cold Frame or Totem) and `soonest` the first one.
 * The same cut `plant` writes (plotCut), so a promised clock is the clock the crop keeps. Pure.
 * @returns {{ readyAt: number, soonest: number, price: number }}
 */
export function plantPreview(state, cropId, at, pid, now) {
  const crop = cropOf(cropId);
  const c = plantStart(state, cropId, now);
  const ids = Array.isArray(at) ? at : typeof at === 'string' ? [at] : [];
  let most = -Infinity;
  let least = Infinity;
  for (const id of ids) {
    const plot = objectOf(state, id);
    if (!isPlot(plot)) continue;
    const { cut } = plotCut(state, crop, plot, c);
    most = Math.max(most, cut);
    least = Math.min(least, cut);
  }
  if (least === Infinity) {
    // no plot named: the farm-wide cut (the calendar's season, rain)
    most = c.baseCut + (c.natural ? GROWTH.season.timeBp : 0) + c.rainbow
      + (crop.growMs >= GROWTH.water.minCropMs && (c.raining || c.rainbow > 0) ? GROWTH.water.cropBp : 0);
    least = most;
  }
  // the smallest cut ripens last
  const first = firstStepMs(state, cropId);
  return { readyAt: now + (first ?? cutMs(crop.growMs, least)), soonest: now + (first ?? cutMs(crop.growMs, most)),
    price: seedPrice(state, crop, pid) };
}

/** May this farm plant `crop` now (its level, not retired)? The Hand's sweep and the Tractor ask the same. */
export const plantable = (state, crop) => isLive(crop) && !crop.retired && levelOf(state) >= crop.unlock;

/**
 * What one stroke can still plant, seed by seed: `take(cropId)` pays for one plot out of the plan (a crate's packets of
 * that crop first, then coins) and says how ('packet' | 'coins'), or null when neither is left.
 */
function seedPurse(state, pid) {
  let coins = state.farm.wallet.coins;
  const left = new Map();
  const price = new Map();
  return (cropId) => {
    if (!price.has(cropId)) {
      price.set(cropId, seedPrice(state, cropOf(cropId), pid));
      left.set(cropId, state.farm.seeds[cropId] ?? 0);
    }
    if (left.get(cropId) > 0) { left.set(cropId, left.get(cropId) - 1); return 'packet'; }
    if (coins < price.get(cropId)) return null;
    coins -= price.get(cropId);
    return 'coins';
  };
}

/** What `plant {id | ids, crop, golden?}` would do now: { ok: [plot id], how: { id: 'packet' | 'coins' }, code }. Pure. */
export function planPlant(state, a, ctx) {
  const crop = cropOf(a.crop);
  if (!plantable(state, crop)) return { code: ERR.LOCKED, ok: [], how: {} };
  const take = seedPurse(state, ctx.pid);
  let golden = state.farm.golden;
  const how = {};
  const r = planBatch(targetsOf(a), (id) => {
    const plot = objectOf(state, id);
    if (!isPlot(plot)) return ERR.NOT_FOUND;
    if (plot.crop) return ERR.OCCUPIED;
    if (a.golden && golden <= 0) return ERR.NO_ITEMS;
    how[id] = take(a.crop);
    if (!how[id]) return ERR.NO_COINS;
    if (a.golden) golden--;
    return null;
  }, SOFT);
  return { ...r, how };
}

/**
 * Plant `picks` ([{ id, crop, how }], planned: every plot is empty and paid for) in order: the one writer of a crop
 * record (`plant` and `sweep`). `a`: the action's args (golden, confirm).
 */
function plantAll(tx, ctx, picks, a) {
  const starts = new Map();
  const packets = new Map();
  let coins = 0;
  const used = new Set();                                // Cold Frames and Sprinklers whose effect this stroke uses
  for (const { id, crop: cropId, how } of picks) {
    const crop = cropOf(cropId);
    if (!starts.has(cropId)) {
      starts.set(cropId, { seed: seedPrice(tx.state, crop, ctx.pid), at: plantStart(tx.state, cropId, ctx.now),
        first: firstStepMs(tx.state, cropId, ctx.rules) });
    }
    const { seed, at, first } = starts.get(cropId);
    const plot = tx.get(['farm', 'objects', id]);
    // in season by the calendar, or by a Greenhouse / Cold Frame: -10 % time, fixed at planting; watered; a Totem
    const { cut, season, forced, sprinkled } = plotCut(tx.state, crop, plot, at, used);
    const rec = { def: cropId, plantedAt: ctx.now, readyAt: ctx.now + (first ?? cutMs(crop.growMs, cut)), by: ctx.pid,
      cycle: plot.cycle, cut };
    if (how === 'packet') { rec.packet = true; packets.set(cropId, (packets.get(cropId) ?? 0) + 1); }
    else { rec.paid = seed; coins += seed; }
    if (a.golden) rec.golden = true;
    if (season) rec.season = true;
    if (forced) rec.forced = true;
    if (sprinkled) rec.water = 'sys';
    tx.set(['farm', 'objects', id, 'crop'], rec);
    tx.del(['farm', 'objects', id, 'rcpt']);             // a used plot is no longer "pristine" (tech §15.3)
    const ev = { e: 'planted', id, crop: cropId, by: ctx.pid };
    if (a.golden) ev.golden = true;
    if (season) ev.season = true;
    if (rec.packet) ev.packet = true;
    tx.emit(ev);
  }
  useReceipts(tx, used);
  // QA r2 F2-03: a planting stroke the farmer confirmed as a BIG_SPEND (the tracker's Plant for later card asks first)
  // tells the partner like any big purchase (GDD §6.3; feedback.js bigSpendLine): an event only, no state
  if (coins > 0 && confirmed(a, ERR.BIG_SPEND) && isBigSpend(tx.state, ctx.pid, ctx.now, coins)) {
    tx.emit({ e: 'bigSpend', by: ctx.pid, coins, acorns: 0, what: picks[0].crop, n: picks.length });
  }
  if (coins > 0) spend(tx, ctx, coins, 'seed');
  for (const [cropId, n] of packets) tx.inc(['farm', 'seeds', cropId], -n, { dropZero: true });
  if (a.golden) tx.inc(['farm', 'golden'], -picks.length);
  formGiants(tx, ctx, picks.map((p) => p.id));
}

export const plant = {
  schema: { ...STROKE, crop: V.content('crops'), golden: V.opt(V.bool) },
  check(state, a, ctx) {
    if (!oneTarget(a)) return ERR.BAD_ARGS;
    return planPlant(state, a, ctx).code;
  },
  apply(tx, a, ctx) {
    const { ok, how } = planPlant(tx.state, a, ctx);
    plantAll(tx, ctx, ok.map((id) => ({ id, crop: a.crop, how: how[id] })), a);
  },
};

// ---- water and partner tend (crops and trees) ---------------------------------------------------------------------

/**
 * What watering `o` would do for `pid`: { mode: 'water' | 'tend', bp, base } or { code }. `state` (optional, M2) adds
 * the waterer's own perk: Grower -5 % extra on crops, Orchardist -5 % extra on trees; and (wave 4) the Well's upgrade.
 */
export function waterPlan(o, pid, ctx, state = null) {
  if (isPlot(o)) {
    if (!o.crop) return { code: ERR.EMPTY };
    const crop = cropOf(o.crop.def);
    if (crop.growMs < GROWTH.water.minCropMs) return { code: ERR.NOT_NEEDED };  // the fast loop has no click tax
    if (isReady(o.crop, ctx.now, ctx.grace)) return { code: ERR.ALREADY_DONE };
    return withPerk(whoWaters(o.crop, pid, GROWTH.water.cropBp, crop.growMs), state, pid, 'grower', 'waterBp');
  }
  if (isTree(o)) {
    if (isReady(o, ctx.now, ctx.grace)) return { code: ERR.ALREADY_DONE };
    return withPerk(whoWaters(o, pid, GROWTH.water.treeBp, defOf(o.def).cycleMs), state, pid, 'orchardist',
      'treeWaterBp');
  }
  return { code: ERR.NOT_FOUND };
}

// + the upgraded Well's bonus (wave 4, owner wish E): every watering, by either player, saves a little more
const withPerk = (plan, state, pid, tree, key) => (plan.code || !state ? plan
  : { ...plan, bp: plan.bp + playerPerk(state, pid, tree, key) + upgradeBonus(state, 'waterBp') });

function whoWaters(rec, pid, bp, base) {
  if (rec.water === undefined) return { mode: 'water', bp, base };
  if (rec.tend !== undefined) return { code: ERR.ALREADY_DONE };
  if (rec.water === pid) return { code: ERR.SELF_ONLY };        // the partner tend is the OTHER player's (R17)
  return { mode: 'tend', bp: COOP.partnerTend.bp, base };
}

/** A stroke's water targets: a Giant's plots stand for its anchor (the whole Giant is watered once). */
const waterTargets = (state, ids) => [...new Set(ids.map((id) => giantAnchorOf(state, id) ?? id))];

export const water = {
  schema: STROKE,
  check(state, a, ctx) {
    if (!oneTarget(a)) return ERR.BAD_ARGS;
    return planBatch(waterTargets(state, targetsOf(a)),
      (id) => waterPlan(objectOf(state, id), ctx.pid, ctx, state).code ?? null, SOFT).code;
  },
  apply(tx, a, ctx) {
    const { ok } = planBatch(waterTargets(tx.state, targetsOf(a)),
      (id) => waterPlan(objectOf(tx.state, id), ctx.pid, ctx, tx.state).code ?? null, SOFT);
    for (const id of ok) {
      const o = tx.get(['farm', 'objects', id]);
      const plan = waterPlan(o, ctx.pid, ctx, tx.state);
      const tree = isTree(o);
      const base = tree ? ['farm', 'objects', id] : ['farm', 'objects', id, 'crop'];
      const rec = tx.get(base);
      const waterer = rec.water;                          // read before the write (tx.get is live)
      const saved = extraCutMs(plan.base, rec.cut ?? 0, plan.bp);
      tx.set([...base, 'cut'], (rec.cut ?? 0) + plan.bp);
      if (saved > 0) tx.set([...base, 'readyAt'], rec.readyAt - saved);
      tx.set([...base, plan.mode], ctx.pid);
      if (tree) tx.del(['farm', 'objects', id, 'rcpt']);
      else if (rec.giant === id) syncGiant(tx, id);
      // `tend` is a PARTNER tend (Hearts): the second watering after the other player; after a Sprinkler ('sys')
      // anyone may add the -5 %, but it helps no partner
      tx.emit({ e: 'watered', id, kind: tree ? 'tree' : 'crop', by: ctx.pid,
        tend: plan.mode === 'tend' && waterer !== 'sys', savedMs: saved });
    }
  },
};

// ---- compost ---------------------------------------------------------------------------------------------------

function compostCode(o, ctx) {
  if (isPlot(o)) {
    if (o.compost) return ERR.ALREADY_DONE;
    if (o.crop && isReady(o.crop, ctx.now, ctx.grace)) return ERR.ALREADY_DONE;   // not once ready (§3.1 rule 5)
    return null;
  }
  if (isTree(o)) return o.compost || isReady(o, ctx.now, ctx.grace) ? ERR.ALREADY_DONE : null;
  return ERR.NOT_FOUND;
}

function planCompost(state, a, ctx) {
  if (levelOf(state) < GROWTH.compost.unlock) return { ok: [], code: ERR.LOCKED };
  let have = available(state, 'compost');
  return planBatch(targetsOf(a), (id) => {
    const c = compostCode(objectOf(state, id), ctx);
    if (c) return c;
    if (have <= 0) return ERR.NO_ITEMS;
    have--;
    return null;
  }, SOFT);
}

export const compost = {
  schema: STROKE,
  check(state, a, ctx) {
    if (!oneTarget(a)) return ERR.BAD_ARGS;
    return planCompost(state, a, ctx).code;
  },
  apply(tx, a, ctx) {
    const { ok } = planCompost(tx.state, a, ctx);
    consume(tx, 'compost', ok.length);
    for (const id of ok) {
      const tree = isTree(tx.get(['farm', 'objects', id]));
      tx.set(['farm', 'objects', id, 'compost'], true);
      tx.del(['farm', 'objects', id, 'rcpt']);
      tx.emit({ e: 'composted', id, kind: tree ? 'tree' : 'crop', by: ctx.pid });
    }
  },
};

// ---- fertilizer (wave 4, owner wish 2) ---------------------------------------------------------------------------

/**
 * Fertilizer (content GROWTH.fertilizer, owner wish 2): the Compost Bin's richer product (content recipe `fertilizer`),
 * spread on a GROWING crop of at least GROWTH.water.minCropMs (a quick crop is re-planted anyway: NOT_NEEDED), once a
 * cycle (`crop.fert` = who spread it, so it goes with the harvest): the crop ripens timeBp of its base grow time sooner
 * on the spot (inside the 50 % floor with every other cut, never before now) and gives bonusUnits more at harvest. It
 * stacks with Compost (the plot's plain +1 and blue-ribbon chance). EMPTY on an empty plot, LOCKED on a Giant.
 */
export const FERTILIZER = Object.freeze({ unlock: 10, item: 'fertilizer', bonusUnits: 2, timeBp: 2500,
  ...(GROWTH.fertilizer ?? {}) });

/** True when Fertilizer plays on this farm: its item exists in this build and the farm has its level. */
export const fertilizerLive = (state) => {
  const it = itemOf(FERTILIZER.item);
  return Boolean(it) && !it.retired && isLive(it) && levelOf(state) >= Math.max(FERTILIZER.unlock ?? 1, it.unlock ?? 1);
};

/** Why crop plot `o` takes no Fertilizer now, or null. Pure (the crop card and the scoop's ghost ask it too). */
export function fertilizeCode(o, ctx) {
  if (!isPlot(o)) return ERR.NOT_FOUND;
  if (!o.crop) return ERR.EMPTY;
  if (o.crop.giant !== undefined) return ERR.LOCKED;                         // a Giant's timers are its anchor's
  if (o.crop.fert !== undefined || isReady(o.crop, ctx.now, ctx.grace)) return ERR.ALREADY_DONE;
  return cropOf(o.crop.def).growMs < GROWTH.water.minCropMs ? ERR.NOT_NEEDED : null;
}

function planFertilize(state, a, ctx) {
  if (!fertilizerLive(state)) return { ok: [], code: ERR.LOCKED };
  let have = available(state, FERTILIZER.item);
  return planBatch(targetsOf(a), (id) => {
    const c = fertilizeCode(objectOf(state, id), ctx);
    if (c) return c;
    if (have <= 0) return ERR.NO_ITEMS;
    have--;
    return null;
  }, SOFT);
}

export const fertilize = {
  schema: STROKE,
  check(state, a, ctx) {
    if (!oneTarget(a)) return ERR.BAD_ARGS;
    return planFertilize(state, a, ctx).code;
  },
  apply(tx, a, ctx) {
    const { ok } = planFertilize(tx.state, a, ctx);
    consume(tx, FERTILIZER.item, ok.length);
    for (const id of ok) {
      const rec = tx.get(['farm', 'objects', id, 'crop']);
      const cut = rec.cut ?? 0;
      const ready = rec.readyAt;                          // read before the writes (tx.get is live)
      const saved = Math.max(0, Math.min(extraCutMs(cropOf(rec.def).growMs, cut, FERTILIZER.timeBp), ready - ctx.now));
      tx.set(['farm', 'objects', id, 'crop', 'cut'], cut + FERTILIZER.timeBp);
      if (saved > 0) tx.set(['farm', 'objects', id, 'crop', 'readyAt'], ready - saved);
      tx.set(['farm', 'objects', id, 'crop', 'fert'], ctx.pid);
      tx.del(['farm', 'objects', id, 'rcpt']);
      tx.emit({ e: 'fertilized', id, kind: 'crop', crop: rec.def, by: ctx.pid, savedMs: saved });
    }
  },
};

/** Milliseconds Fertilizer would save on crop plot `o` now (>= 0). */
const fertSaves = (o, now) => Math.max(0, Math.min(extraCutMs(cropOf(o.crop.def).growMs, o.crop.cut ?? 0,
  FERTILIZER.timeBp), o.crop.readyAt - now));

/**
 * What "Spread on everything" would do now (version 2): { ids, want, have, code }. ids = the growing crops it reaches
 * with the Fertilizer there is, those it saves the most time first (then by id); want = every crop that could take it.
 * code: why it cannot run (LOCKED, NO_ITEMS, NOT_NEEDED: nothing growing can take it), else null. Pure.
 */
export function spreadView(state, ctx, ids = null) {
  if (!fertilizerLive(state)) return { ids: [], want: 0, have: 0, code: ERR.LOCKED };
  const have = available(state, FERTILIZER.item);
  const all = (ids ?? sortedKeys(state.farm.objects)).filter((id) => fertilizeCode(objectOf(state, id), ctx) === null);
  if (!ids) {
    const save = new Map(all.map((id) => [id, fertSaves(state.farm.objects[id], ctx.now)]));
    all.sort((x, y) => save.get(y) - save.get(x) || (x < y ? -1 : 1));
  }
  return { ids: all.slice(0, have), want: all.length, have,
    code: !all.length ? ERR.NOT_NEEDED : have <= 0 ? ERR.NO_ITEMS : null };
}

/** Version 2: Fertilizer on every growing crop that can take it (or on `ids`): the scoop's own stroke, in one tap. */
export const spreadFertilizer = {
  schema: { ids: V.opt(V.list(V.objId, MAX_BATCH)) },
  check(state, a, ctx) {
    return spreadView(state, ctx, a.ids).code;
  },
  apply(tx, a, ctx) {
    const { ids } = spreadView(tx.state, ctx, a.ids);
    fertilize.apply(tx, { ids }, ctx);
    tx.emit({ e: 'fertilizedAll', n: ids.length, by: ctx.pid });
  },
};

// ---- golden soil (version 2, M5) ----------------------------------------------------------------------------------

/**
 * The next soil tier of plot `o`: { tier: 1..3, coins, unlock, ribbonBp }, or null when it is golden already. Pure (the
 * brush's price tag and the plot card ask it too).
 */
export function soilNext(o) {
  const tier = (o?.soil ?? 0) + 1;
  const row = GROWTH.soil.tiers[tier - 1];
  return row ? { tier, ...row } : null;
}

/**
 * What painting golden soil over plots `ids` does now: every plot one tier, in stroke order, as far as the coins go.
 * { ok: [ids], coins, whole, code } (whole: what all of them would cost, with the coins for it; code: why nothing would
 * happen). NOT_FOUND no plot, ALREADY_DONE golden, LOCKED the farm's level, NO_COINS. Pure: the client prices a stroke
 * with it.
 */
export function soilPlan(state, ids) {
  const level = levelOf(state);
  let coins = 0;
  let whole = 0;
  const r = planBatch(ids, (id) => {
    const o = objectOf(state, id);
    if (!isPlot(o)) return ERR.NOT_FOUND;
    const next = soilNext(o);
    if (!next) return ERR.ALREADY_DONE;
    if (level < next.unlock) return ERR.LOCKED;
    whole += next.coins;
    if (state.farm.wallet.coins < coins + next.coins) return ERR.NO_COINS;
    coins += next.coins;
    return null;
  }, SOFT);
  return { ...r, coins, whole };
}

/**
 * `enrichSoil { id | ids }`: golden soil, one tier a plot a stroke, whatever stands on it (GROWTH.soil). It stays with
 * the plot when it moves; its coins join what the plot cost, so selling the plot gives back the same share of both.
 * `max`: what the stroke cost on the painter's screen. A plot the partner painted meanwhile would take its next, dearer
 * layer (QA v2 r1 T-3): then the whole stroke waits for the question (PRICE), or for the coins.
 */
export const enrichSoil = {
  schema: { ...STROKE, max: V.opt(PRICE_SEEN) },
  check(state, a, ctx) {
    if (!oneTarget(a)) return ERR.BAD_ARGS;
    const { code, coins, whole } = soilPlan(state, targetsOf(a));
    if (code) return code;
    if (a.max !== undefined && whole > a.max && !confirmed(a, ERR_PRICE)) return whole > coins ? ERR.NO_COINS : ERR_PRICE;
    return isBigSpend(state, ctx.pid, ctx.now, coins) && !confirmed(a, ERR.BIG_SPEND) ? ERR.BIG_SPEND : null;
  },
  apply(tx, a, ctx) {
    const { ok, coins } = soilPlan(tx.state, targetsOf(a));
    const big = isBigSpend(tx.state, ctx.pid, ctx.now, coins);
    for (const id of ok) {
      const o = tx.get(['farm', 'objects', id]);
      const next = soilNext(o);
      const paid = { coins: (o.paid?.coins ?? 0) + next.coins, acorns: o.paid?.acorns ?? 0 };
      tx.set(['farm', 'objects', id, 'soil'], next.tier);
      tx.set(['farm', 'objects', id, 'paid'], paid);
      tx.del(['farm', 'objects', id, 'rcpt']);
      tx.emit({ e: 'enriched', id, soil: next.tier, coins: next.coins, by: ctx.pid });
    }
    spend(tx, ctx, coins, 'soil');
    if (big) tx.emit({ e: 'bigSpend', by: ctx.pid, coins, acorns: 0, what: 'soil', n: ok.length });
  },
};

// ---- harvest ----------------------------------------------------------------------------------------------------

const rolled = (ctx, bp, ...keys) => bp > 0 && Math.floor(ctx.rng(...keys) * 10_000) < bp;

/**
 * What harvesting plot `id` yields now (pure: the same in check, apply and on every client).
 * Units: yield + 1 with Compost + a blue ribbon's (prized.js: one more unit for the Compost's chance, the Lucky Clover
 * or a Golden Seed; the base yield once more when the golden soil earned it, `soil`) + 1 on the ★3 chance (15 %) + 1 on a Scarecrow's chance (5 %) + 1 on a
 * crate's Lucky Ladybugs' chance while they stay (25 %, 1.0; `lady`). Rolls are keyed by (farmSeed, plot id, plot
 * cycle): client and server agree and a reload cannot re-roll (GDD §9 #46, R16).
 */
export function harvestOf(state, id, ctx, used = null) {
  const plot = objectOf(state, id);
  const c = plot.crop;
  const crop = cropOf(c.def);
  const stars = starsOf(state, c.def);
  const fx = masteryEffects('crops', stars);
  const G = GROWTH.compost;
  let qty = crop.yield;
  let bonus = 0;
  if (plot.compost) bonus += G.bonusUnits;
  if (c.fert !== undefined) bonus += FERTILIZER.bonusUnits;      // wave 4: Fertilizer (stacks with Compost)
  // the blue ribbon: the roll the field already shows (prized.js), plus the harvester's own Grower perk
  const prize = ribbonOf(state, id, { pid: ctx.pid });
  bonus += ribbonUnits(prize, crop.yield);
  if (rolled(ctx, fx.bonusUnitBp, 'star3', id, plot.cycle)) bonus += 1;
  if (rolled(ctx, playerPerk(state, ctx.pid, 'grower', 'bonusUnitBp'), 'perk', id, plot.cycle)) bonus += 1;
  if (rolled(ctx, bonusBpNear(state, plot, 'crops', used), 'scarecrow', id, plot.cycle)) bonus += 1;
  if (pollinated(state, plot, used) && rolled(ctx, GROWTH.bees.pollinationBp, 'pollen', id, plot.cycle)) bonus += 1;
  // a crate's Lucky Ladybugs (1.0): their own chance of one more, while they stay (the roll keyed like the others)
  const lady = rolled(ctx, ladybugBp(state, ctx.now), 'ladybug', id, plot.cycle);
  if (lady) bonus += 1;
  // a crop in season only thanks to a Greenhouse / Cold Frame cannot carry the +10 % sell price into the shared
  // Barn (units are pooled), so it is paid as its expected value: a yield x 10 % chance of one more unit
  if (c.forced && rolled(ctx, crop.yield * GROWTH.season.sellBp, 'forced', id, plot.cycle)) bonus += 1;
  qty += bonus;
  const fresh = ctx.now <= c.readyAt + crop.freshMs;
  // XP in hundredths (RC-13): the stroke adds them to farm.xpFrac and pays whole XP; Fresh adds 10 % on every crop
  const xp100 = crop.xp100 + (fresh ? mulBp(crop.xp100, GROWTH.fresh.xpBonusBp) : 0);
  return { crop: c.def, qty, bonus, ribbon: prize !== null, fresh, xp100, planter: c.by, star: stars,
    ...(prize === 'soil' ? { soil: true } : {}), ...(lady ? { lady: true } : {}) };
}

/** A stroke's plan, plot by plot in order: the returned step says why plot `id` cannot be harvested now, or null. */
function harvestStep(state, ctx) {
  const room = strokeRoom(state);
  return (id) => {
    const plot = objectOf(state, id);
    if (!isPlot(plot)) return ERR.NOT_FOUND;
    if (!plot.crop) return ERR.EMPTY;
    if (!isReady(plot.crop, ctx.now, ctx.grace)) return ERR.NOT_READY;
    if (plot.crop.giant !== undefined) return ERR.LOCKED;   // a Giant is felled with the Axe (actions/giant.js)
    if (room.full(plot.crop.def)) return ERR.STORAGE_FULL;   // at 2 x capacity the crop waits, ripe (GDD §3.6, §9 #4)
    room.add(plot.crop.def, harvestOf(state, id, ctx).qty);
    return null;
  };
}

/** What `harvest {id | ids}` would do now: { ok: [plot id], code }. Pure. */
export const planHarvest = (state, a, ctx) => planBatch(targetsOf(a), harvestStep(state, ctx), SOFT);

/** Harvest the plots `ok` (planned) in order: the one writer of a harvest (`harvest` and `sweep`). */
function harvestAll(tx, ctx, ok) {
  const from = tx.events.length;
  // read every outcome BEFORE writing: the scarecrow/stars of the stroke's state apply to the whole stroke
  const used = new Set();                                // Scarecrows and hives whose chance this stroke used
  const outs = ok.map((id) => [id, harvestOf(tx.state, id, ctx, used)]);
  useReceipts(tx, used);
  let frac = tx.state.farm.xpFrac ?? 0;
  for (const [id, h] of outs) {
    frac += h.xp100;
    const xp = Math.floor(frac / 100);                    // whole XP paid with this plot; the rest carries over
    frac -= xp * 100;
    const plot = tx.get(['farm', 'objects', id]);
    intake(tx, h.crop, h.qty);
    proofDeed(tx, 'harvest', h.crop, h.qty);
    if (h.ribbon) restoreDeed(tx, ctx, 'prized_crop', 1);    // the Stone Bridge's Fair Prizes (GDD §5.9)
    tx.set(['farm', 'objects', id, 'crop'], null);
    tx.set(['farm', 'objects', id, 'cycle'], plot.cycle + 1);
    tx.del(['farm', 'objects', id, 'compost']);
    // what grew here (v2): "the same again" knows it when the plot stands empty
    if (plot.last !== h.crop) tx.set(['farm', 'objects', id, 'last'], h.crop);
    tx.emit({ e: 'harvested', id, crop: h.crop, qty: h.qty, by: ctx.pid, planter: h.planter, xp, xp100: h.xp100,
      fresh: h.fresh, ribbon: h.ribbon, bonus: h.bonus, star: h.star, ...(h.soil ? { soil: true } : {}),
      ...(h.lady ? { lady: true } : {}) });
  }
  if (frac !== (tx.state.farm.xpFrac ?? 0)) tx.set(['farm', 'xpFrac'], frac);
  autoSell(tx, ctx, from);                                // "keep N, sell the rest": the goods of this stroke only
}

export const harvest = {
  schema: STROKE,
  check(state, a, ctx) {
    if (!oneTarget(a)) return ERR.BAD_ARGS;
    return planHarvest(state, a, ctx).code;
  },
  apply(tx, a, ctx) {
    harvestAll(tx, ctx, planHarvest(tx.state, a, ctx).ok);
  },
};

// ---- sweep (v2) ---------------------------------------------------------------------------------------------------

/** "Plant what grew here" (the `crop` argument of `sweep`). */
export const SAME = 'same';

/**
 * What `sweep {ids, crop}` would do now, plot by plot in order: a ripe plot is harvested, then planted; an empty one is
 * planted; anything else is passed over. `crop` 'same': the crop just harvested there, on an empty plot the last one
 * that grew there (`plot.last`). A harvest never waits for the planting: out of coins, or a crop this farm may not plant
 * now (retired, a later level), and the plot is only harvested.
 * @returns {{ ripe: string[], picks: Array<{ id: string, crop: string, how: string }>, short: boolean,
 *   full: number, code: string | null }}  short: a plot was left empty for want of coins; full: ripe plots the Barn had no
 *   room for; code: why nothing at all would happen (economy.whyNone), else null
 */
export function planSweep(state, a, ctx) {
  const reap = harvestStep(state, ctx);
  const take = seedPurse(state, ctx.pid);
  const out = { ripe: [], picks: [], short: false, full: 0, code: null };
  let first = null;
  for (const id of a.ids) {
    const why = reap(id);
    const plot = objectOf(state, id);
    if (why === null) out.ripe.push(id);
    else if (why !== ERR.EMPTY) {
      if (why === ERR.STORAGE_FULL) out.full++;
      first = whyNone(first, why);
      continue;
    }
    const cropId = a.crop !== SAME ? a.crop : why === null ? plot.crop.def : plot.last;
    const crop = cropId === undefined ? undefined : cropOf(cropId);
    if (!crop) { if (why) first ??= ERR.EMPTY; continue; }
    if (!plantable(state, crop)) { if (why) first ??= ERR.LOCKED; continue; }
    const how = take(cropId);
    if (how) out.picks.push({ id, crop: cropId, how });
    else { out.short = true; if (why) first = whyNone(first, ERR.NO_COINS); }
  }
  if (!out.ripe.length && !out.picks.length) out.code = first ?? ERR.EMPTY;
  return out;
}

/** The planting half of a sweep, once its harvest is in: { picks, short } over the plots that stand empty in `state`. */
function sweepSeeds(state, a, ctx) {
  const take = seedPurse(state, ctx.pid);
  const picks = [];
  let short = false;
  for (const id of a.ids) {
    const plot = objectOf(state, id);
    if (!isPlot(plot) || plot.crop) continue;
    const cropId = a.crop !== SAME ? a.crop : plot.last;
    const crop = cropId === undefined ? undefined : cropOf(cropId);
    if (!crop || !plantable(state, crop)) continue;
    const how = take(cropId);
    if (how) picks.push({ id, crop: cropId, how });
    else short = true;
  }
  return { picks, short };
}

/**
 * `sweep { ids, crop: cropId | 'same' }` (v2): one pull over the field. Every plot gets exactly what `harvest` and then
 * `plant` would give it on the same state (the same writers, the same events), in one action and one journal line; a
 * closing `swept` says what came of it. The credit (XP, level-ups, stars) is settled after both, as for any action: a
 * level-up reached by a sweep finishes everything growing (owner rule 2026-10-04), the plots it just planted included.
 * The planting is planned again after the harvest: what a "keep N" rule just sold may pay for the seeds, as by hand.
 * The Tractor works in the same strokes (`sweepPlots`; machines.js), so its level-up finishes what it planted as well.
 */
export function sweepPlots(tx, a, ctx) {
  const { ripe, full } = planSweep(tx.state, a, ctx);
  if (ripe.length) harvestAll(tx, ctx, ripe);
  const { picks, short } = sweepSeeds(tx.state, a, ctx);
  if (picks.length) plantAll(tx, ctx, picks, a);
  return { harvested: ripe.length, planted: picks.length, ...(short ? { short: true } : {}), ...(full ? { full } : {}) };
}

export const sweep = {
  schema: { ids: V.list(V.objId, MAX_BATCH), crop: V.any(V.oneOf(SAME), V.content('crops')) },
  check(state, a, ctx) {
    return planSweep(state, a, ctx).code;
  },
  apply(tx, a, ctx) {
    tx.emit({ e: 'swept', by: ctx.pid, ...sweepPlots(tx, a, ctx) });
  },
};

// ---- uproot --------------------------------------------------------------------------------------------------------

/** Seed refund of uprooting plot `o` now: everything paid inside the undo window, nothing after (§3.1 rule 2). */
export function uprootRefund(o, now) {
  const c = o.crop;
  const inWindow = now < c.plantedAt + SAFETY.undoMs;
  return { coins: inWindow ? c.paid ?? 0 : 0, packet: inWindow && c.packet === true,
    golden: inWindow && c.golden === true };
}

const uprootCode = (o, ctx) => (!isPlot(o) ? ERR.NOT_FOUND : !o.crop ? ERR.EMPTY
  : isReady(o.crop, ctx.now, ctx.grace) ? ERR.ALREADY_DONE                // a ripe crop is harvested, never thrown away
    : o.crop.giant !== undefined ? ERR.LOCKED : null);                     // nor is a growing Giant

export const uproot = {
  schema: STROKE,
  check(state, a, ctx) {
    if (!oneTarget(a)) return ERR.BAD_ARGS;
    return planBatch(targetsOf(a), (id) => uprootCode(objectOf(state, id), ctx), SOFT).code;
  },
  apply(tx, a, ctx) {
    const { ok } = planBatch(targetsOf(a), (id) => uprootCode(objectOf(tx.state, id), ctx), SOFT);
    let coins = 0;
    for (const id of ok) {
      const o = tx.get(['farm', 'objects', id]);
      const crop = o.crop.def;
      const r = uprootRefund(o, ctx.now);
      coins += r.coins;
      if (r.packet) tx.inc(['farm', 'seeds', crop], 1, { dropZero: true });
      if (r.golden) tx.inc(['farm', 'golden'], 1);
      tx.set(['farm', 'objects', id, 'crop'], null);
      tx.emit({ e: 'uprooted', id, crop, by: ctx.pid, refund: r.coins });
    }
    if (coins > 0) refund(tx, ctx, coins, 'uproot');
  },
};

// ---- Grandma's seed basket (GDD §9 #31) ---------------------------------------------------------------------------

/** null when the basket may be claimed now, else why not. Broke, nothing growing, nothing to sell, once a day. */
export function basketCode(state, now) {
  if (state.farm.basketDay === dayIndex(now, state.meta.tz)) return ERR.ALREADY_DONE;
  const cheapest = Math.min(...liveAt('crops', levelOf(state)).map((c) => c.seed));
  if (state.farm.wallet.coins >= cheapest) return ERR.LOCKED;
  for (const o of Object.values(state.farm.objects)) if (isPlot(o) && o.crop) return ERR.LOCKED;
  for (const n of Object.values(state.farm.seeds)) if (n > 0) return ERR.LOCKED;
  for (const item of [...Object.keys(state.farm.inventory), ...Object.keys(state.farm.overflow)]) {
    if (itemOf(item)?.sellable) return ERR.LOCKED;
  }
  return null;
}

export const seedBasket = {
  schema: {},
  check(state, a, ctx) {
    return basketCode(state, ctx.now);
  },
  apply(tx, a, ctx) {
    const B = BOOSTS.seedBasket;
    tx.set(['farm', 'basketDay'], dayIndex(ctx.now, tx.state.meta.tz));
    tx.inc(['farm', 'seeds', B.crop], B.plantings, { dropZero: true });
    tx.emit({ e: 'seedBasket', crop: B.crop, n: B.plantings, by: ctx.pid });
  },
};

// ---- rain (GDD §5.10) ----------------------------------------------------------------------------------------------

/** Rain hours the farm still has to apply: the window is capped at RAIN_SCAN hours (crops grow <= 24 h in M1a). */
const RAIN_SCAN = 24 * 30;

/** Rain hours in (farm.rain.at, hourIndex(now)], ascending (at most RAIN_SCAN back). */
export function rainHoursDue(state, now) {
  const to = hourIndex(now);
  const from = Math.max(state.farm.rain.at + 1, to - RAIN_SCAN + 1);
  const out = [];
  for (let h = from; h <= to; h++) if (weatherAt(state.meta.farmSeed, h, state.meta.createdAt) === 'rain') out.push(h);
  return out;
}

/** Start of the next rain hour after the last one applied (Infinity when none within RAIN_SCAN hours). */
export function nextRainAt(state, now) {
  const from = Math.max(state.farm.rain.at + 1, hourIndex(now) - RAIN_SCAN + 1);
  for (let h = from; h < from + RAIN_SCAN; h++) {
    if (weatherAt(state.meta.farmSeed, h, state.meta.createdAt) === 'rain') return h * HOUR_MS;
  }
  return Infinity;
}

/**
 * `_rain {}` (system): at the start of a rain hour every growing, unwatered crop of >= 30 min and every growing,
 * unwatered tree is watered (the base -15 % / -20 %, by 'sys'; the partner tend still adds its -5 %). One action
 * catches up every rain hour the server missed, each applied to what was growing at that hour's start.
 */
export const _rain = {
  schema: {},
  check(state, a, ctx) {
    return rainHoursDue(state, ctx.now).length ? null : ERR.NOT_READY;
  },
  apply(tx, a, ctx) {
    const hours = rainHoursDue(tx.state, ctx.now);
    const ids = [];
    for (const h of hours) {
      const t = h * HOUR_MS;
      for (const id of sortedKeys(tx.state.farm.objects)) {
        const o = tx.state.farm.objects[id];
        let base = null;
        let rec = null;
        let bp = 0;
        if (isPlot(o) && o.crop && o.crop.water === undefined && cropOf(o.crop.def).growMs >= GROWTH.water.minCropMs) {
          if (o.crop.giant !== undefined && o.crop.giant !== id) continue;   // the anchor waters the whole Giant
          [base, rec, bp] = [['farm', 'objects', id, 'crop'], o.crop, GROWTH.water.cropBp];
          if (!(rec.plantedAt <= t && t < rec.readyAt)) continue;
        } else if (isTree(o) && o.water === undefined) {
          [base, rec, bp] = [['farm', 'objects', id], o, GROWTH.water.treeBp];
          if (!(rec.startedAt <= t && t < rec.readyAt)) continue;
        } else continue;
        const span = isTree(o) ? defOf(o.def).cycleMs : cropOf(o.crop.def).growMs;
        const saved = extraCutMs(span, rec.cut ?? 0, bp);
        const ready = rec.readyAt - saved;               // read before the writes (rec is live)
        tx.set([...base, 'cut'], (rec.cut ?? 0) + bp);
        if (saved > 0) tx.set([...base, 'readyAt'], ready);
        tx.set([...base, 'water'], 'sys');
        if (isPlot(o) && o.crop.giant === id) syncGiant(tx, id);
        ids.push(id);
      }
    }
    tx.set(['farm', 'rain'], { at: hourIndex(ctx.now) });
    if (ids.length) tx.emit({ e: 'rained', ids, hours: hours.length });
  },
};
