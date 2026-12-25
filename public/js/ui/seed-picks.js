// The seed strip's choice (version 2, playui): which few seeds a farmer sees first. Five places, one thumb:
//   Same again · Best in 1 hour · Best tonight · Overnight · All seeds
// "Best" = the most coins one plot earns (what the Market pays now for its harvest, less the seed) among the crops that
// are ripe by then, ONE harvest: a farmer who comes back in an hour harvests once, however often Wheat could have grown.
// Ripe-by comes from the rules (plantPreview: season, mastery, rain, a Totem by the plot), so the clock is the crop's own.
//   1 hour      60 minutes from now
//   tonight     21:00 on the farm's clock; no such choice from 19:30 on
//   overnight   the next 07:00 that is more than 4 hours away
// A window whose best is a shorter window's best says nothing new: its place goes to the next best crop, by its own name.
// A farm with four crops or fewer sees just those. DOM-free, pure.
import { live } from '../../../shared/content/index.js';
import { plantable, plantPreview } from '../../../shared/rules/actions/farming.js';
import { unitPrice } from '../../../shared/rules/economy.js';
import { dayIndex } from '../../../shared/rules/calendar.js';
import { localAt } from '../../../shared/rules/coop.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** The hours the two later windows end at, and how far away they must be to be worth a choice. */
export const EVENING = Object.freeze({ hour: 21, least: 90 * MIN });
export const MORNING = Object.freeze({ hour: 7, least: 4 * HOUR });
/** A farm with this few crops sees them all, by name. */
export const FEW = 4;

/** The windows open at `now`: [{ key: 'hour' | 'tonight' | 'night', end }], the nearest first. Pure. */
export function seedWindows(now, tz) {
  const day = dayIndex(now, tz);
  const out = [{ key: 'hour', end: now + HOUR }];
  const evening = localAt(tz, day, EVENING.hour);
  if (evening - now >= EVENING.least) out.push({ key: 'tonight', end: evening });
  let morning = localAt(tz, day, MORNING.hour);
  if (morning - now < MORNING.least) morning = localAt(tz, day + 1, MORNING.hour);
  out.push({ key: 'night', end: morning });
  return out.sort((a, b) => a.end - b.end);                 // at 01:00 the morning comes before the evening
}

/** What one plot of every crop open to this farmer costs, earns and when it is ripe. Pure. */
export function seedOffers(state, pid, now, at = null) {
  return live('crops').filter((c) => plantable(state, c)).map((c) => {
    const p = plantPreview(state, c.id, at, pid, now);
    return { crop: c.id, price: p.price, readyAt: p.readyAt, net: c.yield * unitPrice(state, c.id, now) - p.price };
  });
}

const better = (a, b) => b.net - a.net || a.readyAt - b.readyAt || (a.crop < b.crop ? -1 : 1);

/**
 * The strip's chips between "Same again" and "All seeds": [{ key, crop, price, readyAt, net }], the soonest first;
 * key 'hour' | 'tonight' | 'night', or 'crop' (shown by its own name). `same` = the crop "Same again" plants, or null.
 * @returns {{ same: object | null, picks: object[], few: boolean }}
 */
export function seedPicks(state, pid, now, { at = null, same = null, max = 3 } = {}) {
  const offers = seedOffers(state, pid, now, at);
  const bySoon = (a, b) => a.readyAt - b.readyAt;
  if (offers.length <= FEW) return { same: null, picks: offers.sort(bySoon).map((o) => ({ ...o, key: 'crop' })), few: true };
  const best = offers.sort(better);
  const picks = [];
  const has = (crop) => picks.some((p) => p.crop === crop);
  for (const w of seedWindows(now, state.meta.tz)) {
    const o = best.find((x) => x.readyAt <= w.end);
    if (o && !has(o.crop)) picks.push({ ...o, key: w.key });
  }
  for (const o of best) if (picks.length < max && !has(o.crop)) picks.push({ ...o, key: 'crop' });
  return { same: offers.find((o) => o.crop === same) ?? null, picks: picks.sort(bySoon), few: false };
}

/** The plots with nothing on them, in the farm's order. Pure. */
export function barePlots(state) {
  return Object.keys(state?.farm?.objects ?? {}).filter((id) => state.farm.objects[id].def === 'plot' && !state.farm.objects[id].crop).sort();
}

/**
 * What planting `ids` costs: one crop for all, or (crop null, "Same again") each plot's own last one, `fallback` where
 * none is known. The farm's seed packets pay first, as `plant` does. { coins, groups: [{ crop, ids }] } Pure.
 */
export function plantCost(state, pid, now, ids, crop, fallback = null) {
  const by = new Map();
  for (const id of ids) {
    const own = state.farm.objects[id]?.last;
    const c = crop ?? (own && plantable(state, live('crops').find((x) => x.id === own)) ? own : fallback);
    if (c) by.set(c, [...(by.get(c) ?? []), id]);
  }
  let coins = 0;
  const groups = [...by].map(([c, list]) => {
    coins += Math.max(0, list.length - (state.farm.seeds?.[c] ?? 0)) * plantPreview(state, c, null, pid, now).price;
    return { crop: c, ids: list };
  });
  return { coins, groups };
}
