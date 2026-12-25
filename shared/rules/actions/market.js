// The Market Stand and the General Store (GDD §3.6 "Sell surplus", §4.3 "Selling and buying", §4.10, §6.3 Keep N,
// §9 #6-#8, #15, #25). Prices are computed here from content and state; the client sends only item + quantity.
// Owned by rules-economy.
//
//   sell {item, qty}        V x mastery ★1 x season x Demand (+50 % on the day's two Demand items, first 50 units a
//                           day, farm-wide); selling below the item's Keep N asks RESERVED (who set it: keptOf)
//        keep?              version 2, "Tidy up": at least so many stay, and everything somebody waits for (auto-sale.js
//                           floorOf); only what is above that by now is sold, at most qty, ALREADY_DONE when nothing is
//   sellSurplus {goods: true}  the 20 lowest-value sellable stacks above max(10, Keep N) are sold down to it, at the
//                           plain price (never the Demand bonus, which stays for a deliberate sale); the sale is
//                           remembered for 10 minutes in `farm.surplus` (GDD §3.6 preview and undo, RC-25)
//   undoSurplus {}          inside those 10 minutes, either player buys the whole sale back at the same prices: the
//                           goods return, the coins leave, and the coins stop counting as earned
//   storeBuy {item, qty}    emergency feed at its store price (2.5 x V); feed is a supply (version 2), so a full Barn
//                           never refuses it; any other good would answer STORAGE_FULL
//   setKeep {item, n|null}  version 2: the item's "keep N, sell the rest" rule (null = no rule); it sells nothing by
//                           itself, it runs at the end of a farmer's own strokes (shared/rules/auto-sale.js)
import { itemOf, MARKET, SAFETY } from '../../content/index.js';
import { ERR } from '../../net/protocol.js';
import { V, confirmed } from '../schema.js';
import { dayIndex } from '../calendar.js';
import {
  available, consume, earn, intake, keptOf, saleOf, unitPrice, levelOf, stockOf, overflowOf, barnCap, ledger, isSupply,
} from '../economy.js';
import { autoOf, floorOf } from '../auto-sale.js';
import { payCode, pay } from './decor.js';

/** RESERVED unless the sale leaves at least the Keep N (or the player confirmed). */
const keepCode = (state, a, item, qty) => (available(state, item) - qty < keptOf(state, item).n
  && !confirmed(a, ERR.RESERVED) ? ERR.RESERVED : null);

/**
 * How many a sale takes now: `qty`, or with `keep` no more than what stands above it. Both farmers tidying up at once each
 * sent the number they had seen, and less stayed than either had chosen (QA v2 r1 T-5).
 */
const saleQty = (state, a) => (a.keep === undefined ? a.qty
  : Math.min(a.qty, Math.max(0, available(state, a.item) - floorOf(state, a.item, a.keep))));

export const sell = {
  schema: { item: V.content('items'), qty: V.qty, keep: V.opt(V.int(0, 1_000_000)) },
  check(state, a) {
    if (!itemOf(a.item).sellable) return ERR.LOCKED;
    if (a.keep !== undefined) return saleQty(state, a) > 0 ? null : ERR.ALREADY_DONE;
    if (available(state, a.item) < a.qty) return ERR.NO_ITEMS;
    return keepCode(state, a, a.item, a.qty);
  },
  apply(tx, a, ctx) {
    const qty = saleQty(tx.state, a);
    const sale = saleOf(tx.state, a.item, qty, ctx.now, ctx.pid);
    consume(tx, a.item, qty);
    if (sale.coins > 0) earn(tx, ctx, sale.coins, 'sell');
    if (sale.demand > 0) {
      const day = dayIndex(ctx.now, tx.state.meta.tz);
      const d = tx.state.farm.demand;
      const n = d.day === day ? { ...d.n } : {};
      n[a.item] = (n[a.item] ?? 0) + sale.demand;
      tx.set(['farm', 'demand'], { day, n });
    }
    tx.emit({ e: 'sold', item: a.item, qty, coins: sale.coins, by: ctx.pid, demand: sale.demand });
  },
};

/**
 * What "Sell surplus" would sell now: [{ item, qty, coins }] for the MARKET.barn.surplusStacks lowest-value stacks
 * (unit price, then id) holding more than max(surplusKeep, Keep N). Supplies stay: they take no room in the Barn (v2),
 * except with `supplies` (a sale made before version 2). Pure: the banner previews with it.
 */
export function surplusOf(state, now, { supplies = false } = {}) {
  const B = MARKET.barn;
  const items = new Set([...Object.keys(state.farm.inventory), ...Object.keys(state.farm.overflow)]);
  const rows = [];
  for (const item of [...items].sort()) {
    if (!itemOf(item)?.sellable || (!supplies && isSupply(item))) continue;
    const keep = Math.max(B.surplusKeep, keptOf(state, item).n);
    const qty = available(state, item) - keep;
    if (qty > 0) rows.push({ item, qty, unit: unitPrice(state, item, now) });
  }
  rows.sort((x, y) => x.unit - y.unit || (x.item < y.item ? -1 : 1));
  return rows.slice(0, B.surplusStacks).map((r) => ({ item: r.item, qty: r.qty, coins: r.unit * r.qty }));
}

export const sellSurplus = {
  // Every client of version 2 sends `goods: true`. A line without it is one an older build accepted and journaled: that
  // sale took supplies too, and it must replay to the same coin or the lines after it are refused (M26).
  schema: { goods: V.opt(V.bool) },
  check(state, a, ctx) {
    return surplusOf(state, ctx.now, { supplies: !a.goods }).length ? null : ERR.NO_ITEMS;
  },
  apply(tx, a, ctx) {
    let coins = 0;
    const rows = surplusOf(tx.state, ctx.now, { supplies: !a.goods });
    for (const row of rows) {
      consume(tx, row.item, row.qty);
      coins += row.coins;
      tx.emit({ e: 'sold', item: row.item, qty: row.qty, coins: row.coins, by: ctx.pid, demand: 0, surplus: true });
    }
    if (coins > 0) earn(tx, ctx, coins, 'sell:surplus');
    tx.set(['farm', 'surplus'], { at: ctx.now, until: ctx.now + SAFETY.undoMs, by: ctx.pid, coins, rows });
  },
};

/** Why the last "Sell surplus" cannot be undone now (null = it can). */
export function undoSurplusCode(state, now) {
  const u = state.farm.surplus;
  if (!u) return ERR.NOT_FOUND;
  if (now >= u.until) return ERR.NOT_REFUNDABLE;
  return state.farm.wallet.coins < u.coins ? ERR.NO_COINS : null;
}

export const undoSurplus = {
  schema: {},
  check(state, a, ctx) {
    return undoSurplusCode(state, ctx.now);
  },
  apply(tx, a, ctx) {
    const u = tx.get(['farm', 'surplus']);
    const { coins, rows } = u;                         // read before the delete
    if (coins > 0) {
      // the exact reverse of earn(): the sale never happened, so it is not "coins earned" (High Roller, §5.4)
      tx.inc(['farm', 'wallet', 'coins'], -coins);
      tx.inc(['farm', 'stats', 'coins.earned'], -coins, { dropZero: true });
      ledger(tx, ctx, -coins, 'undo:surplus');
    }
    for (const r of rows) {
      intake(tx, r.item, r.qty);
      tx.inc(['farm', 'stats', `sold.${r.item}`], -Math.min(r.qty, tx.state.farm.stats[`sold.${r.item}`] ?? 0),
        { dropZero: true });
    }
    tx.del(['farm', 'surplus']);
    tx.emit({ e: 'surplusUndone', coins, rows: rows.map((r) => ({ item: r.item, qty: r.qty })), by: ctx.pid });
  },
};

export const storeBuy = {
  schema: { item: V.content('items'), qty: V.qty },
  check(state, a, ctx) {
    const it = itemOf(a.item);
    if (!(it.storePrice > 0) || levelOf(state) < (it.unlock ?? 1)) return ERR.LOCKED;
    if (!isSupply(a.item) && (overflowOf(state) > 0 || stockOf(state) + a.qty > barnCap(state))) return ERR.STORAGE_FULL;
    return payCode(state, a, ctx, { coins: it.storePrice * a.qty, acorns: 0 });
  },
  apply(tx, a, ctx) {
    const coins = itemOf(a.item).storePrice * a.qty;
    pay(tx, ctx, { coins, acorns: 0 }, `store:${a.item}`, a.item);
    intake(tx, a.item, a.qty);
    tx.emit({ e: 'purchased', item: a.item, qty: a.qty, coins, acorns: 0, by: ctx.pid });
  },
};

// ---- "keep N, sell the rest" (version 2, gameplay M4) ---------------------------------------------------------------

export const setKeep = {
  schema: { item: V.content('items'), n: V.orNull(V.int(0, SAFETY.keep.max)) },
  check(state, a) {
    if (a.n !== null && !itemOf(a.item).sellable) return ERR.LOCKED;
    const cur = autoOf(state, a.item);
    return (cur ? cur.n : null) === a.n ? ERR.ALREADY_DONE : null;
  },
  apply(tx, a, ctx) {
    if (a.n === null) tx.del(['farm', 'auto', a.item]);
    else tx.set(['farm', 'auto', a.item], { n: a.n, by: ctx.pid });
    tx.emit({ e: 'autoSet', item: a.item, n: a.n, by: ctx.pid });
  },
};
