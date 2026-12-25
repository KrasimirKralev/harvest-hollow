// version 2, phase 2 (lane playui): the Market. What can be bought stands first, in the order of the opening; a stand with
// nothing to sell says what is on its way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './ui-qa2-dom.js';
import { farmAt, put, T0 } from './helpers/rules-goals.js';
import { storeCards } from '../public/js/ui/panels/model.js';
import { shopOrder, growing } from '../public/js/ui/panels/market.js';
import { cropOf } from '../shared/content/index.js';

installDom();

test('a shelf opens with what the wallet buys now; bought or unaffordable a moment later, nothing moves', () => {
  const s = farmAt(12);
  put(s, 'mill');
  s.farm.wallet.coins = 1500;
  const at = {};
  const cards = () => storeCards(s, 'buildings', { now: T0, pid: 'p1' }).filter((c) => (c.unlock ?? 1) <= 12);
  const first = shopOrder(cards(), at);
  const kind = (c) => (c.tray > 0 ? 0 : !c.code ? 1 : c.code === 'NO_COINS' ? 2 : 3);
  const kinds = first.map(kind);
  assert.deepEqual(kinds, [...kinds].sort((a, b) => a - b), 'waiting, affordable, to save for, enough of them');
  assert.ok(new Set(kinds).size > 1);
  assert.equal(first.length, cards().length);
  s.farm.wallet.coins = 0;
  assert.deepEqual(shopOrder(cards(), at).map((c) => c.id), first.map((c) => c.id), 'the visit keeps its order');
  s.farm.wallet.coins = 1_000_000;
  assert.deepEqual(shopOrder(cards(), at).map((c) => c.id), first.map((c) => c.id), 'rich in the middle of it: still');
  const late = first.findLast((c) => !(c.code === 'CAP') && !c.owned).id;
  s.farm.storage = { ...s.farm.storage, [late]: 1 };
  assert.deepEqual(shopOrder(cards(), at).map((c) => c.id), first.map((c) => c.id), 'one waits in the tray: it moves only at the next opening');
  const next = shopOrder(cards(), {});
  const place = (l) => l.findIndex((c) => c.id === late);
  assert.ok(place(next) < place(first), 'the next opening sorts again: what waits stands in front');
  assert.deepEqual(next.map(kind), next.map(kind).sort((a, b) => a - b));
});

test('what grows is on its way: one line a crop, the soonest first, what all of it brings', () => {
  const s = farmAt(5);
  for (const o of Object.values(s.farm.objects)) if (o.def === 'plot') o.crop = null;
  assert.deepEqual(growing(s, T0), []);
  const plots = Object.values(s.farm.objects).filter((o) => o.def === 'plot');
  plots[0].crop = { def: 'corn', readyAt: T0 + 90_000 };
  plots[1].crop = { def: 'wheat', readyAt: T0 + 50_000 };
  plots[2].crop = { def: 'wheat', readyAt: T0 + 20_000 };
  const g = growing(s, T0);
  assert.deepEqual(g.map((r) => [r.crop, r.units, r.readyAt - T0]), [['wheat', 2 * cropOf('wheat').yield, 20_000], ['corn', cropOf('corn').yield, 90_000]]);
  assert.ok(g.every((r) => r.coins > 0));
});
