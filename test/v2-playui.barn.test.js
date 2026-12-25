// version 2, phase 2 (lane playui): the Barn's panel and "Tidy up". What a rule keeps is the rules' (test/v2-rules.auto-
// sale.test.js); here: the preview's sum is the sum the taps pay, a number sends only what it changes, no zero filters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ui-shell.js';
import { filterKinds, keepScale, keepActs } from '../public/js/ui/panels/barn.js';
import { tidyPlan, TIDY_ROWS } from '../public/js/ui/panels/tidy-plan.js';
import { barnView } from '../public/js/ui/panels/model.js';
import { runAction, makeCtx } from '../shared/rules/index.js';
import { available } from '../shared/rules/economy.js';
import { fillable } from '../shared/rules/orders-board.js';
import { ruleWaits } from '../public/js/ui/machine-words.js';
import { storyFarm } from './helpers/ui-panels.js';

const NOW = 1_800_000_000_000;
let seq = 1;
const act = (s, type, args) => {
  const r = runAction(s, { type, args }, makeCtx(s, { now: NOW, pid: 'p1', cid: 'zz', seq: seq++, grace: 0 }));
  assert.ok(r.ok, `${type} ${JSON.stringify(args)}: ${r.code}`);
  return r;
};
const farm = (inv) => { const { state } = storyFarm({ now: NOW }); state.farm.inventory = { ...inv }; state.farm.overflow = {}; state.farm.keep = {}; state.farm.auto = {}; return state; };

test('Tidy up: the sum on the button is what the sales pay, and every good ends on its number', () => {
  const s = farm({ wheat: 87, corn: 45, egg: 21, carrot: 12, planks: 60 });
  s.farm.keep.corn = { n: 30, by: 'p1' };
  const p = tidyPlan(s, NOW, 'p1');
  assert.deepEqual(p.rows.map((r) => [r.item, r.qty, r.floor]), [['wheat', 67, 20], ['corn', 15, 30], ['egg', 1, 20]], 'supplies stay, Keep N stays');
  const was = s.farm.wallet.coins;
  for (const r of p.rows) act(s, 'sell', { item: r.item, qty: r.qty });
  assert.equal(s.farm.wallet.coins - was, p.coins);
  assert.equal(tidyPlan(s, NOW, 'p1').units, 0);
});

test('Tidy up: a good left out or on its own number changes only itself; a rule keeps its number', () => {
  const s = farm({ wheat: 87, corn: 45 });
  const base = tidyPlan(s, NOW, 'p1');
  const off = tidyPlan(s, NOW, 'p1', { off: new Set(['wheat']) });
  assert.equal(off.units, base.units - 67);
  assert.equal(off.rows.length, 2, 'it stays in the list to be taken back');
  const per = tidyPlan(s, NOW, 'p1', { per: { corn: 45 } });
  assert.deepEqual(per.rows.map((r) => r.item), ['wheat', 'corn'], 'a slider at the top keeps its row');
  assert.equal(per.units, 67);
  act(s, 'setKeep', { item: 'wheat', n: 50 });
  const ruled = tidyPlan(s, NOW, 'p1');
  assert.deepEqual(ruled.rows.find((r) => r.item === 'wheat'), { ...ruled.rows.find((r) => r.item === 'wheat'), n: 50, qty: 37, rule: true });
});

test('Tidy up: a wall of goods is offered in parts, the fullest first', () => {
  const s = farm(Object.fromEntries(['wheat', 'corn', 'carrot', 'soybean', 'potato', 'tomato', 'strawberry', 'sunflower', 'pumpkin', 'blueberry', 'cabbage', 'onion', 'egg', 'milk', 'wool']
    .map((k, i) => [k, 30 + i])));
  const p = tidyPlan(s, NOW, 'p1');
  assert.ok(p.rows.length <= TIDY_ROWS);
  assert.equal(p.rows.length + p.more, tidyPlan(s, NOW, 'p1', { rows: 99 }).rows.length);
  for (let i = 1; i < p.rows.length; i++) assert.ok(p.rows[i - 1].have >= p.rows[i].have);
});

test('the Barn offers no filter that counts nothing, and none at all for one kind', () => {
  const s = farm({ wheat: 5, planks: 9 });
  let v = barnView(s);
  assert.deepEqual(filterKinds(v.groups, v.stacks), []);
  s.farm.inventory.egg = 2;
  v = barnView(s);
  assert.deepEqual(filterKinds(v.groups, v.stacks).map((g) => [g.id, g.n]), [['crops', 5], ['animal', 2]]);
});

test('a stack\'s number: Keep N alone, the rule alone, or both when both are set; nothing when nothing changes', () => {
  const s = farm({ wheat: 87 });
  assert.deepEqual(keepActs(s, 'wheat', 0), []);
  assert.deepEqual(keepActs(s, 'wheat', 20).map((a) => a.type), ['keep']);
  act(s, 'setKeep', { item: 'wheat', n: 10 });
  assert.deepEqual(keepActs(s, 'wheat', 20), [{ type: 'setKeep', args: { item: 'wheat', n: 20 } }]);
  act(s, 'keep', { item: 'wheat', n: 10 });
  assert.deepEqual(keepActs(s, 'wheat', 20).map((a) => a.type), ['setKeep', 'keep']);
  assert.deepEqual(keepActs(s, 'wheat', 10), []);
  for (const [have, n] of [[3, 0], [87, 20], [612, 0], [20, 9999]]) {
    const { max, step } = keepScale(have, n);
    assert.ok(max >= Math.min(9999, Math.max(have, n)) && max / step <= 1000 && step >= 1, `${have}/${n}: ${max} by ${step}`);
  }
});

test('Tidy up leaves the goods of an order that is ready now, and says who they wait for (QA r1 O-2)', () => {
  const s = farm({ cotton: 52, rose: 60, sunflower: 40, corn: 45 });
  const items = (o) => ({ order: { items: o }, pin: null, flag: null });
  s.farm.orders.slots = { 0: items({ cotton: 31, rose: 34 }), 1: items({ sunflower: 41 }), 2: { ...items({ corn: 30 }), pin: 'p1' } };
  s.farm.folk.posts = {}; s.farm.town.cur = null; s.farm.barge.docked = false;
  const p = tidyPlan(s, NOW, 'p1');
  const row = (i) => p.rows.find((r) => r.item === i);
  assert.deepEqual(['cotton', 'rose', 'sunflower', 'corn'].map((i) => row(i).floor), [31, 34, 20, 30], 'an order that is not ready waits for nobody');
  assert.equal(ruleWaits(row('cotton')), '31 wait for: a ready order');
  assert.equal(ruleWaits(row('corn')), '30 wait for: a pinned order');
  assert.equal(ruleWaits(row('sunflower')), null);
  for (const r of p.rows) act(s, 'sell', { item: r.item, qty: r.qty, keep: r.floor });
  assert.equal(available(s, 'cotton'), 31);
  assert.ok(fillable(s, s.farm.orders.slots[0].order), 'it can still be delivered');
  assert.equal(tidyPlan(s, NOW, 'p1').units, 0);
});

test('two farmers tidy up at once, or the partner pins an order first: what the sheet promised to keep stays (QA r1 T-5)', () => {
  const s = farm({ apple: 28, cotton: 52 });
  s.farm.orders.slots = {}; s.farm.folk.posts = {}; s.farm.town.cur = null; s.farm.barge.docked = false;
  const sale = { item: 'apple', qty: 11, keep: 17 };
  act(s, 'sell', sale);
  const again = runAction(s, { type: 'sell', args: sale }, makeCtx(s, { now: NOW, pid: 'p2', cid: 'yy', seq: seq++, grace: 0 }));
  assert.equal(again.code, 'ALREADY_DONE');
  assert.equal(available(s, 'apple'), 17);
  s.farm.orders.slots = { 0: { order: { items: { cotton: 31 } }, pin: 'p2', flag: null } };
  const r = act(s, 'sell', { item: 'cotton', qty: 32, keep: 20 });
  assert.equal(r.tx.events.find((e) => e.e === 'sold').qty, 21);
  assert.equal(available(s, 'cotton'), 31);
  act(s, 'sell', { item: 'cotton', qty: 5 });
  assert.equal(available(s, 'cotton'), 26, 'a sale by hand asks nobody');
});
