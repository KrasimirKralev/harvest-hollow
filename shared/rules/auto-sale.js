// "Keep N, sell the rest" (version 2, gameplay M4): the opt-in rule that keeps the Barn from jamming.
//
// farm.auto = { [item]: { n, by } }   n = the units the farmers want to keep, by = who set the rule (one shared list)
//
// It starts empty and an item without a rule is never sold. A rule runs in ONE place: at the end of a farmer's own
// stroke that brought goods in (harvest, trees, animals, trays, a felled Giant; a machine's run, which is made of those
// strokes), and only for the goods that stroke brought in. Never for an undo, a refund, a cancel, a reward, a store
// purchase or a system intake: those call economy.intake() alone, the strokes call autoSell() after it.
//
// What always stays (floorOf): the rule's n, the item's Keep N, and everything somebody waits for: orders pinned or
// flagged "Need help", the townsfolk's open requests, the village project's goods, the open Restoration project's slots
// and flagged barge crates. One pile serves them all, so the floor is the largest of (n, Keep N, the sum of the wants).
//
// Price: the item's normal price (unitPrice, and the seller's own Artisan perk), never the day's Demand bonus, whose
// units stay for a sale by hand. The sale is a real one (coins earned, a "sell" deed), but rolls no Old Coins, so the
// size of the strokes that filled the Barn changes nothing. Pure and predicted: both screens and the server agree.
import { itemOf, isLive, AUTO_SALE, SAFETY } from '../content/index.js';
import {
  available, barnCount, barnRoomMax, consume, earn, isSupply, keptOf, saleOf, stockOf, barnCap,
} from './economy.js';
import { sortedKeys } from './order.js';
import { openProject, slotNeed, slotHave, bundleDone } from './actions/restoration.js';

const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/** The rule of an item: { n, by }, or null. */
export const autoOf = (state, item) => own(state.farm.auto, item) ?? null;

/**
 * Who waits for `item` now: [{ k: 'order' | 'folk' | 'town' | 'restore' | 'barge', n }], in that order. Pure: the Barn
 * panel names them ("6 wait for a pinned order").
 */
export function claimsOf(state, item) {
  const f = state.farm;
  const sum = { order: 0, folk: 0, town: 0, restore: 0, barge: 0 };
  for (const s of Object.values(f.orders?.slots ?? {})) {
    if (s.order && (s.pin || s.flag)) sum.order += own(s.order.items, item) ?? 0;
  }
  for (const p of Object.values(f.folk?.posts ?? {})) if (p && p.done === null) sum.folk += own(p.items, item) ?? 0;
  for (const g of f.town?.cur?.goods ?? []) if (g.item === item) sum.town += Math.max(0, g.qty - g.got);
  const p = openProject(state);
  for (const b of p?.bundles ?? []) {
    if (bundleDone(state, p.id, b.id)) continue;
    b.slots.forEach((slot, i) => {
      if (slot.item === item) sum.restore += Math.max(0, slotNeed(p, slot).need - slotHave(state, p.id, b.id, i));
    });
  }
  for (const c of Object.values(f.barge?.docked ? f.barge.crates : {})) {
    if (c.item === item && c.by === null && c.flag) sum.barge += c.qty;
  }
  return Object.entries(sum).filter(([, n]) => n > 0).map(([k, n]) => ({ k, n }));
}

/** The units of `item` a rule with `n` never sells below (header). */
export const floorOf = (state, item, n) => Math.max(n, keptOf(state, item).n,
  claimsOf(state, item).reduce((t, c) => t + c.n, 0));

/** What a rule of `n` would sell of `item` now if it ran: { qty, coins, floor }. Pure (the preview before setting it). */
export function tidyOf(state, item, n, now, pid) {
  const floor = floorOf(state, item, n);
  const qty = itemOf(item)?.sellable ? Math.max(0, available(state, item) - floor) : 0;
  return { qty, coins: qty > 0 ? saleOf(state, item, qty, now, pid, { demand: false }).coins : 0, floor };
}

/** The goods an event of a farmer's stroke brought into the Barn (event name -> [items]); no other event counts. */
const BRINGS = {
  harvested: (e) => [e.crop],
  picked: (e) => [e.item],
  chopped: (e) => [e.item],
  cleared: (e) => (e.item ? [e.item] : []),
  collected: (e) => (e.good ? [e.item, e.good] : [e.item]),
  crafted: (e) => [e.item],
};

/**
 * The end of a farmer's own stroke, whose events start at `from` (tx.events.length before its first write): sell what
 * the rules of the goods it brought in do not keep. One coin movement for the stroke, one `sold` { auto: true } event
 * per item. Returns the coins.
 */
export function autoSell(tx, ctx, from) {
  if (!Object.hasOwn(tx.state.players, ctx.pid)) return 0;            // never for a system action
  const items = new Set();
  for (const e of tx.events.slice(from)) for (const item of BRINGS[e.e]?.(e) ?? []) items.add(item);
  let coins = 0;
  for (const item of [...items].sort()) {
    const rule = autoOf(tx.state, item);
    if (!rule) continue;
    const sale = tidyOf(tx.state, item, rule.n, ctx.now, ctx.pid);
    if (sale.qty <= 0) continue;
    consume(tx, item, sale.qty);
    coins += sale.coins;
    tx.emit({ e: 'sold', item, qty: sale.qty, coins: sale.coins, by: ctx.pid, demand: 0, auto: true });
  }
  if (coins > 0) earn(tx, ctx, coins, 'sell:auto');
  return coins;
}

/**
 * The room a farmer's own stroke has in the Barn: `full(item)` before a target, `add(item, qty)` after it. A supply takes
 * no room; a good with a rule takes only what the rule leaves there (the rest is sold when the stroke ends), so a farm
 * with rules is never told STORAGE_FULL by goods it does not keep. check() and apply() plan with the same object.
 */
export function strokeRoom(state) {
  const max = barnRoomMax(state);
  let held = barnCount(state);
  const have = new Map();             // item with a rule -> units it will have after this stroke
  const floors = new Map();
  const after = (item, qty) => {
    const rule = autoOf(state, item);
    if (!rule || !itemOf(item)?.sellable) return null;
    if (!floors.has(item)) floors.set(item, floorOf(state, item, rule.n));
    const cur = have.get(item) ?? available(state, item);
    return { cur, next: Math.min(cur + qty, Math.max(floors.get(item), 0)) };
  };
  return {
    full(item) {
      if (held < max || isSupply(item)) return false;
      const r = after(item, 1);
      return !r || r.next > r.cur;
    },
    add(item, qty) {
      if (isSupply(item)) return;
      const r = after(item, qty);
      if (!r) { held += qty; return; }
      held += r.next - r.cur;
      have.set(item, r.next);
    },
  };
}

/** Every rule for the panel, item id order: [{ item, n, by, have, floor, claims, kept, qty, coins }] (qty: sold next). */
export function autoView(state, now, pid) {
  return sortedKeys(state.farm.auto ?? {}).map((item) => {
    const r = state.farm.auto[item];
    const t = tidyOf(state, item, r.n, now, pid);
    return { item, n: r.n, by: r.by, have: available(state, item), floor: t.floor, claims: claimsOf(state, item),
      kept: keptOf(state, item).n, qty: t.qty, coins: t.coins };
  });
}

/**
 * What "Tidy up" offers: the fullest goods without a rule, with what a rule of AUTO_SALE.keep would sell now:
 * [{ item, have, n, qty, coins }], most units first. `over` = the units above the Barn's capacity (0 = no hurry).
 */
export function tidyView(state, now, pid, { rows = AUTO_SALE.rows, keep = AUTO_SALE.keep } = {}) {
  const out = [];
  for (const item of new Set([...Object.keys(state.farm.inventory), ...Object.keys(state.farm.overflow)])) {
    if (isSupply(item) || autoOf(state, item) || !isLive(itemOf(item)) || !itemOf(item).sellable) continue;
    const t = tidyOf(state, item, keep, now, pid);
    if (t.qty > 0) out.push({ item, have: available(state, item), n: keep, qty: t.qty, coins: t.coins });
  }
  out.sort((a, b) => b.qty - a.qty || (a.item < b.item ? -1 : 1));
  return { over: Math.max(0, barnCount(state) - barnCap(state)), stock: stockOf(state), rows: out.slice(0, rows) };
}

/** Every rule is well formed (validateState): { item: { n, by } } of sellable goods. */
export const autoOk = (auto, isPid) => auto !== null && typeof auto === 'object' && !Array.isArray(auto)
  && Object.entries(auto).every(([k, r]) => itemOf(k) && r !== null && typeof r === 'object'
    && Object.keys(r).length === 2 && Number.isSafeInteger(r.n) && r.n >= 0 && r.n <= SAFETY.keep.max && isPid(r.by));
