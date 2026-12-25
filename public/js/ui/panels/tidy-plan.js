// "Tidy up" (version 2, gameplay M4), the numbers behind the Barn's tile and its sheet (panels/tidy.js). The rules decide
// what a keep number leaves for sale (shared/rules/auto-sale.js: never what a pinned order, a neighbour or Keep N waits
// for), and the goods of an order that can be delivered now stay as well (QA r1 O-2); the coins are what the Market pays for exactly those units now, the day's Demand included. DOM-free.
import { readyGoods } from '../../../../shared/rules/orders-board.js';
import { AUTO_SALE } from '../../../../shared/content/index.js';
import { tidyView, tidyOf, autoOf, autoView, claimsOf } from '../../../../shared/rules/auto-sale.js';
import { saleOf, keptOf } from '../../../../shared/rules/economy.js';

/** More goods than one screen lists at once would be a wall: the fullest ones first, the next time the next ones. */
export const TIDY_ROWS = 12;

/**
 * What one "Tidy up" sells: { rows: [{ item, have, n, floor, claims, kept, qty, coins, rule, off }], units, coins, more }.
 *   keep   how many stay of every good (content AUTO_SALE.keep)
 *   per    { item: n } a good's own number
 *   off    a Set of goods left alone (listed, not counted)
 * A good with a rule of its own keeps the rule's number. Most units first; `more` = goods past the list.
 */
export function tidyPlan(state, now, pid, { keep = AUTO_SALE.keep, per = {}, off = new Set(), rows: max = TIDY_ROWS } = {}) {
  const items = [...tidyView(state, now, pid, { rows: Infinity, keep: 0 }).rows.map((r) => r.item), ...autoView(state, now, pid).map((r) => r.item)];
  const ready = readyGoods(state);
  const all = [];
  for (const item of items) {
    const rule = autoOf(state, item);
    const n = per[item] ?? rule?.n ?? keep;
    const held = ready[item] ? claimsOf(state, item).reduce((a, c) => a + c.n, ready[item]) : 0;
    const sale = tidyOf(state, item, Math.max(n, held), now, pid);
    // a good whose own number leaves nothing stays listed: its slider is under the finger
    if (sale.qty <= 0 && per[item] === undefined) continue;
    const have = (state.farm.inventory[item] ?? 0) + (state.farm.overflow[item] ?? 0);
    all.push({ item, have, n, floor: sale.floor, claims: claimsOf(state, item), kept: keptOf(state, item).n, qty: sale.qty, coins: sale.qty > 0 ? saleOf(state, item, sale.qty, now, pid).coins : 0, rule: Boolean(rule), off: off.has(item) });
  }
  // the order does not follow the sliders: a row never jumps from under the finger
  all.sort((a, b) => b.have - a.have || (a.item < b.item ? -1 : 1));
  const rows = all.slice(0, max);
  for (const r of rows) if (ready[r.item]) r.claims.push({ k: 'ready', n: ready[r.item] });
  const on = rows.filter((r) => !r.off && r.qty > 0);
  return { rows, units: on.reduce((a, r) => a + r.qty, 0), coins: on.reduce((a, r) => a + r.coins, 0), more: all.length - rows.length };
}
