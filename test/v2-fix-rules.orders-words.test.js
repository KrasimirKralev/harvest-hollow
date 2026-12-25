// QA round 2 S-8: "Orders pay more than the stand, in coins and XP" stood over an order of 9 coins and 1 XP for 6 Wheat that
// the stand buys for 12 coins. One order in three pays fewer coins; coins and XP TOGETHER are always more (8 coins a point).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { farmAt, runDue, HOUR } from './helpers/rules-goals.js';
import { allLand } from './helpers/rules.js';
import { itemOf, ORDERS } from '../shared/content/index.js';

test('coins and XP together beat the stand on every order; the coins alone do not', () => {
  let fewer = 0;
  for (const level of [2, 10, 29]) {
    for (let seed = 1; seed <= 12; seed++) {
      const s = farmAt(level, { seed });
      allLand(s);
      runDue(s, Date.UTC(2026, 5, 1) + seed * HOUR);
      for (const { order } of Object.values(s.farm.orders.slots)) {
        if (!order) continue;
        const stand = Object.entries(order.items).reduce((sum, [id, n]) => sum + itemOf(id).sell * n, 0);
        if (order.coins < stand) fewer++;
        assert.ok(order.coins + order.xp * ORDERS.xpDiv > stand, `L${level}: ${JSON.stringify(order)}`);
      }
    }
  }
  assert.ok(fewer > 20, 'so a line may not promise more coins');
});

test('every line that sets orders above the stand or the market says "together" (EN and BG)', () => {
  const root = new URL('../', import.meta.url);
  let seen = 0;
  for (const dir of ['public/js/i18n/en/', 'public/js/i18n/bg/', 'shared/content/']) {
    for (const f of fs.readdirSync(new URL(dir, root)).filter((n) => n.endsWith('.js'))) {
      for (const [m] of fs.readFileSync(new URL(dir + f, root), 'utf8').matchAll(/(pays? more than the (market|stand)|плащат повече от (пазара|сергията))[^.!?'"`]*/gi)) {
        seen++;
        assert.match(m, /in coins and XP together|в монети и опит заедно/, `${dir}${f}: ${m}`);
      }
    }
  }
  assert.ok(seen >= 18);
});
