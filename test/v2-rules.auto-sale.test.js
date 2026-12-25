// Version 2, M4: "keep N, sell the rest" (shared/rules/auto-sale.js, setKeep). Money and goods of real farms: the rule
// sells only what a farmer's own stroke brought in, only above everything somebody waits for, never twice, never after
// an undo, a refund, a reward, a purchase or a system intake, and both screens predict what the server decides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { itemOf, SAFETY, CONTENT } from '../shared/content/index.js';
import { available, barnCap, barnRoomMax, demandLeft, demandOf, unitPrice, intake, normalize } from '../shared/rules/economy.js';
import { autoSell, autoView, claimsOf, floorOf, tidyOf, tidyView } from '../shared/rules/auto-sale.js';
import { barnUpgradePlan } from '../shared/rules/actions/storage.js';
import { LEDGER_MAX } from '../shared/content/config.js';
import { Tx } from '../shared/rules/tx.js';
import { makeCtx } from '../shared/rules/index.js';
import { validateState } from '../shared/rules/state.js';
import { ERR } from '../shared/net/protocol.js';
import { farmAt, give, placeDef, allLand, evs, run, must, idsOf, obj, ledgerBalanced, T0, HOUR, MIN } from './helpers/rules.js';
import { plain, coopHarness } from './helpers.js';

const BIG = { confirm: ['BIG_SPEND'] };
const plots = (s, n) => idsOf(s, 'plot').slice(0, n);
const rule = (s, item, n, o) => must(s, 'setKeep', { item, n }, o);
/** Nobody waits for anything (setup only): no orders, folk requests, town project, barge or open restoration. */
function nobodyWaits(s) {
  s.farm.orders.slots = {};
  s.farm.folk.posts = {};
  s.farm.town.cur = null;
  for (const p of CONTENT.restoration.values()) {
    s.farm.restore[p.id] = { s: {}, b: Object.fromEntries(p.bundles.map((b) => [b.id, T0])), done: T0 };
  }
  s.farm.barge.docked = false;
  return s;
}
const autoSold = (r) => evs(r, 'sold').filter((e) => e.auto);

test('setKeep: a rule per item, one shared list, who set it is on it; it sells nothing by itself', () => {
  const s = farmAt(20);
  give(s, 'wheat', 90);
  const coins = s.farm.wallet.coins;
  assert.deepEqual(s.farm.auto, {}, 'a farm starts without a single rule');
  const r = rule(s, 'wheat', 20, { pid: 'p2' });
  assert.deepEqual(s.farm.auto, { wheat: { n: 20, by: 'p2' } });
  assert.deepEqual(evs(r, 'autoSet'), [{ e: 'autoSet', item: 'wheat', n: 20, by: 'p2' }]);
  assert.equal(available(s, 'wheat'), 90);
  assert.equal(s.farm.wallet.coins, coins);
  assert.equal(run(s, 'setKeep', { item: 'wheat', n: 20 }).code, ERR.ALREADY_DONE);
  rule(s, 'wheat', 0);
  assert.deepEqual(s.farm.auto.wheat, { n: 0, by: 'p1' });
  rule(s, 'wheat', null);
  assert.deepEqual(s.farm.auto, {});
  assert.equal(run(s, 'setKeep', { item: 'wheat', n: null }).code, ERR.ALREADY_DONE);
  assert.equal(run(s, 'setKeep', { item: 'chicken_feed', n: 5 }).code, ERR.LOCKED, 'feed is never sold');
  for (const n of [-1, 1.5, SAFETY.keep.max + 1, '3', undefined]) {
    assert.equal(run(s, 'setKeep', { item: 'wheat', n }).code, ERR.BAD_ARGS, String(n));
  }
  assert.equal(run(s, 'setKeep', { item: 'nope', n: 5 }).code, ERR.BAD_ARGS);
  assert.deepEqual(validateState(s), []);
});

test('a harvest sells what the rule does not keep: plain price, one coin line, deed and stat, no Demand units', () => {
  const s = nobodyWaits(farmAt(20));
  give(s, 'wheat', 30);
  const ids = plots(s, 6);
  must(s, 'plant', { ids, crop: 'wheat' });
  rule(s, 'wheat', 20);
  const now = T0 + 2 * HOUR;
  const L = s.farm.ledger.n;
  const r = must(s, 'harvest', { ids }, { now });
  const got = evs(r, 'harvested').reduce((n, e) => n + e.qty, 0);
  const [sale] = autoSold(r);
  assert.equal(autoSold(r).length, 1);
  assert.equal(sale.qty, 30 + got - 20);
  assert.equal(available(s, 'wheat'), 20);
  assert.equal(sale.coins, sale.qty * unitPrice(s, 'wheat', now));
  assert.equal(sale.demand, 0);
  const rows = [];
  for (let i = L; i < s.farm.ledger.n; i++) rows.push(s.farm.ledger.rows[String(i % LEDGER_MAX)]);
  assert.deepEqual(rows.filter((x) => x.reason === 'sell:auto').map((x) => [x.n, x.by]), [[sale.coins, 'p1']]);
  assert.equal(s.farm.stats['sold.wheat'], sale.qty);
  assert.deepEqual(validateState(s), []);
});

test('never the Demand bonus and never an album roll: its units stay for a sale by hand', () => {
  const s = nobodyWaits(farmAt(24, { seed: 9 }));
  let now = T0;
  while (!CONTENT.crops.has(demandOf(s, now).raw)) now += 24 * HOUR;     // a day on which a crop is in demand
  const crop = demandOf(s, now).raw;
  const ids = plots(s, 6);
  must(s, 'plant', { ids, crop }, { now });
  for (const id of ids) s.farm.objects[id].crop.readyAt = now;
  rule(s, crop, 0, { now });
  const left = demandLeft(s, crop, now);
  const r = must(s, 'harvest', { ids }, { now });
  const [sale] = autoSold(r);
  assert.equal(sale.coins, sale.qty * unitPrice(s, crop, now));
  assert.ok(left > 0 && demandLeft(s, crop, now) === left);
  assert.ok(!evs(r, 'found').some((e) => e.source === 'sell'));
  // the same sale by hand does use them: the check above is not empty
  give(s, crop, sale.qty);
  const byHand = must(s, 'sell', { item: crop, qty: sale.qty }, { now });
  assert.ok(evs(byHand, 'sold')[0].demand > 0 && evs(byHand, 'sold')[0].coins > sale.coins);
});

test('it never sells what somebody waits for: Keep N, pinned and flagged orders, folk, town, restoration, barge', () => {
  const s = nobodyWaits(farmAt(28));
  allLand(s);
  assert.deepEqual(claimsOf(s, 'wheat'), []);
  assert.equal(floorOf(s, 'wheat', 5), 5);
  const order = (o) => ({ order: { items: { wheat: 12 } }, ...o });
  s.farm.orders.slots = { 0: order({ pin: 'p1' }), 1: order({ flag: 'p2' }), 2: order({}) };
  assert.deepEqual(claimsOf(s, 'wheat'), [{ k: 'order', n: 24 }], 'a plain order waits for nobody');
  s.farm.folk.posts = { a: { items: { wheat: 7 }, done: null }, b: { items: { wheat: 9 }, done: { by: 'p1' } } };
  s.farm.town.cur = { goods: [{ item: 'wheat', qty: 10, got: 4, by: {} }, { item: 'egg', qty: 3, got: 0, by: {} }] };
  s.farm.barge.docked = true;
  s.farm.barge.crates = { 0: { item: 'wheat', qty: 5, by: null, flag: 'p1' }, 1: { item: 'wheat', qty: 50, by: null },
    2: { item: 'wheat', qty: 50, by: 'p1', flag: 'p1' } };
  assert.deepEqual(claimsOf(s, 'wheat'), [{ k: 'order', n: 24 }, { k: 'folk', n: 7 }, { k: 'town', n: 6 }, { k: 'barge', n: 5 }]);
  assert.equal(floorOf(s, 'wheat', 5), 42);
  s.farm.keep.wheat = { n: 60, by: 'p2' };
  assert.equal(floorOf(s, 'wheat', 5), 60, 'one pile: the largest want wins');
  delete s.farm.keep.wheat;
  give(s, 'wheat', 100);
  const t = tidyOf(s, 'wheat', 5, T0, 'p1');
  assert.deepEqual([t.qty, t.floor], [58, 42]);
  // the open restoration project's missing goods
  const p = [...CONTENT.restoration.values()].find((x) => x.bundles.some((b) => b.slots.some((y) => itemOf(y.item)?.sellable)));
  delete s.farm.restore[p.id];
  const slot = p.bundles.flatMap((b) => b.slots).find((y) => itemOf(y.item)?.sellable);
  assert.ok(claimsOf(s, slot.item).some((c) => c.k === 'restore' && c.n > 0), `${p.id} waits for ${slot.item}`);
});

/** A farm with a rule of 0 on every sellable good, so any wrongly placed sale would show. */
function greedy() {
  const s = nobodyWaits(farmAt(28, { coins: 5_000_000 }));
  allLand(s);
  for (const i of CONTENT.items.values()) if (i.sellable) s.farm.auto[i.id] = { n: 0, by: 'p1' };
  return s;
}

test('never on an undo, a refund, a cancel, a purchase, a reward, a gift or a system intake', () => {
  // each of these really brings sellable goods in (checked), and nothing is sold
  const s = greedy();
  const quiet = (what, item, r) => {
    assert.ok(r.ok, what);
    assert.deepEqual(evs(r, 'sold').filter((e) => e.auto), [], `${what} sold something`);
    assert.ok(available(s, item) > 0, `${what}: no ${item} came in, the check is empty`);
  };
  // undo of "Sell surplus"
  give(s, 'wheat', 60);
  must(s, 'sellSurplus', { goods: true });
  const left = available(s, 'wheat');
  const u = must(s, 'undoSurplus', {}, { now: T0 + MIN });
  quiet('undoSurplus', 'wheat', u);
  assert.equal(available(s, 'wheat'), 60);
  assert.ok(left < 60);
  // cancel of a waiting queue item: its inputs come back
  const bakery = placeDef(s, 'bakery', BIG);
  give(s, 'flour', 20);
  give(s, 'egg', 20);
  must(s, 'craft', { id: bakery, recipe: 'bread' });
  must(s, 'craft', { id: bakery, recipe: 'bread' });
  const k = obj(s, bakery).queue[1].k;
  const flour = available(s, 'flour');
  const c = must(s, 'cancel', { id: bakery, k });
  assert.ok(available(s, 'flour') > flour);
  quiet('cancel', 'flour', c);
  // system intakes: a balloon crate that goes to the Barn by itself, a restoration bundle, a baby's coin, the rain
  const tx = new Tx(s);
  intake(tx, 'egg', 5);
  normalize(tx);
  assert.equal(autoSell(tx, makeCtx(s, { now: T0, pid: 'sys', cid: 'sys', seq: 9, grace: 0 }), 0), 0, 'the system never sells');
  assert.equal(tx.events.filter((e) => e.e === 'sold').length, 0);
  // rewards inside an action (a level-up's or a quest's goods): nothing the stroke itself did not bring in
  const s2 = greedy();
  give(s2, 'egg', 40);
  const ids = plots(s2, 2);
  must(s2, 'plant', { ids, crop: 'wheat' });
  const r = must(s2, 'harvest', { ids }, { now: T0 + HOUR });
  assert.deepEqual([...new Set(evs(r, 'sold').map((e) => e.item))], ['wheat'], 'the eggs were not this stroke\'s');
  assert.ok(available(s2, 'egg') >= 40);
  // a store purchase never triggers a rule
  assert.deepEqual(evs(must(s2, 'storeBuy', { item: 'chicken_feed', qty: 3 }), 'sold'), []);
});

test('every stroke of the farmers\' own sells: fruit, animal goods and their blue-ribbon good, trays, debris wood', () => {
  const s = greedy();
  s.farm.keep = {};
  const tree = placeDef(s, 'apple_tree', BIG);
  Object.assign(s.farm.objects[tree], { matureAt: T0, startedAt: T0, readyAt: T0 });
  assert.deepEqual(autoSold(must(s, 'harvestTree', { id: tree }, { now: T0 + MIN })).map((e) => e.item), ['apple']);
  const coop = placeDef(s, 'coop', BIG);
  must(s, 'buyAnimal', { def: 'chicken', adult: true, home: coop, ...BIG });
  const [hen] = Object.keys(s.farm.objects).filter((id) => s.farm.objects[id].home === coop);
  Object.assign(s.farm.objects[hen], { fedAt: T0, readyAt: T0 });
  assert.deepEqual(autoSold(must(s, 'tend', { id: hen }, { now: T0 + MIN })).map((e) => e.item), ['egg']);
  const bakery = placeDef(s, 'bakery', BIG);
  give(s, 'flour', 20);
  give(s, 'egg', 20);
  must(s, 'craft', { id: bakery, recipe: 'bread' });
  assert.deepEqual(autoSold(must(s, 'collectTray', { id: bakery }, { now: T0 + 5 * HOUR })).map((e) => e.item), ['bread']);
});

test('a rule makes room: goods it sells never answer STORAGE_FULL, others still do', () => {
  const s = nobodyWaits(farmAt(20));
  const ids = plots(s, 4);
  must(s, 'plant', { ids, crop: 'wheat' });
  s.farm.inventory.egg = barnCap(s);
  s.farm.overflow.egg = barnRoomMax(s) - barnCap(s);
  const now = T0 + 2 * HOUR;
  assert.equal(run(s, 'harvest', { ids }, { now }).code, ERR.STORAGE_FULL);
  rule(s, 'wheat', 0);
  const r = must(s, 'harvest', { ids }, { now });
  assert.equal(evs(r, 'harvested').length, 4);
  assert.equal(available(s, 'wheat'), 0);
  assert.deepEqual(validateState(s), []);
  // a floor above what is there: the goods have to fit after all
  must(s, 'plant', { ids, crop: 'wheat' });
  rule(s, 'wheat', 500);
  assert.equal(run(s, 'harvest', { ids }, { now: now + 2 * HOUR }).code, ERR.STORAGE_FULL);
});

test('the previews say exactly what happens: tidyView before a rule, autoView after it', () => {
  const s = farmAt(22);
  give(s, 'wheat', 80);
  give(s, 'egg', 45);
  give(s, 'corn', 12);
  give(s, 'wood', 300);
  const t = tidyView(s, T0, 'p1');
  assert.deepEqual(t.rows.map((r) => [r.item, r.n, r.qty]), [['wheat', 20, 60], ['egg', 20, 25]], 'supplies are not in the way');
  rule(s, 'wheat', 20);
  assert.deepEqual(tidyView(s, T0, 'p1').rows.map((r) => r.item), ['egg']);
  const [v] = autoView(s, T0, 'p1');
  assert.deepEqual([v.item, v.n, v.by, v.have, v.qty, v.coins], ['wheat', 20, 'p1', 80, 60, t.rows[0].coins]);
});

test('coins stay on the books and goods add up over many strokes with rules', () => {
  const s = nobodyWaits(farmAt(20, { coins: 5000 }));
  const start = s.farm.wallet.coins;
  rule(s, 'wheat', 7);
  const ids = plots(s, 6);
  let now = T0;
  let got = 0;
  let sold = 0;
  for (let i = 0; i < 12; i++) {
    must(s, 'plant', { ids, crop: 'wheat' }, { now });
    now += HOUR;
    const r = must(s, 'harvest', { ids }, { now, pid: i % 2 ? 'p1' : 'p2' });
    got += evs(r, 'harvested').reduce((n, e) => n + e.qty, 0);
    sold += autoSold(r).reduce((n, e) => n + e.qty, 0);
    assert.ok(available(s, 'wheat') <= 7);
  }
  assert.equal(got - sold, available(s, 'wheat'));
  assert.ok(sold > 0);
  assert.ok(ledgerBalanced(s, start));
});

test('both phones predict the sale the server makes, also when the partner changes the rule at that moment', () => {
  const h = coopHarness({ seed: 11 });
  const act = (c, type, args) => c.store.act(type, args);
  const ids = idsOf(h.state, 'plot').slice(0, 4);
  act(h.a, 'plant', { ids, crop: 'wheat' });
  h.flush();
  act(h.b, 'setKeep', { item: 'wheat', n: 2 });
  h.flush();
  h.clock.advance(HOUR);
  act(h.a, 'harvest', { ids });
  act(h.b, 'setKeep', { item: 'wheat', n: 5 });
  h.flush();
  assert.deepEqual(plain(h.a.store.state), plain(h.state));
  assert.deepEqual(plain(h.b.store.state), plain(h.state));
  assert.ok((h.state.farm.stats['sold.wheat'] ?? 0) > 0);
});

test('"Sell surplus" leaves the supplies; a line journaled before version 2 (no `goods`) replays with them, to the coin', () => {
  const s = nobodyWaits(farmAt(24));
  s.farm.inventory = {};
  give(s, 'wheat', 40);
  give(s, 'planks', 60);
  const old = structuredClone(plain(s));
  const now = must(s, 'sellSurplus', { goods: true });
  assert.deepEqual(evs(now, 'sold').map((e) => [e.item, e.qty]), [['wheat', 30]]);
  assert.equal(available(s, 'planks'), 60);
  const before = must(old, 'sellSurplus', {});
  assert.deepEqual(evs(before, 'sold').map((e) => [e.item, e.qty]).sort(), [['planks', 50], ['wheat', 30]]);
  assert.equal(old.farm.wallet.coins - s.farm.wallet.coins, 50 * unitPrice(old, 'planks', T0));
  // a Barn with nothing but supplies has no surplus today, and the old line is still accepted
  const only = nobodyWaits(farmAt(24));
  only.farm.inventory = {};
  give(only, 'planks', 60);
  assert.equal(run(only, 'sellSurplus', { goods: true }).code, ERR.NO_ITEMS);
  must(only, 'sellSurplus', {});
});

test('the Barn upgrade names what is missing and where it is made', () => {
  const s = farmAt(20);
  allLand(s);
  s.farm.barn = 3;
  assert.equal(barnUpgradePlan(s).goods.every((g) => g.make === null), true, 'no Sawmill yet');
  const mill = placeDef(s, 'sawmill', BIG);
  give(s, 'planks', 200);
  let p = barnUpgradePlan(s);
  const crates = p.goods.find((g) => g.item === 'wooden_crate');
  assert.equal(p.code, ERR.NO_ITEMS);
  assert.deepEqual([crates.make.id, crates.make.recipe, crates.make.runs, crates.make.code], [mill, 'wooden_crate',
    crates.missing, null]);
  assert.equal(crates.make.can, Math.min(crates.missing, obj(s, mill).slots));
  for (let i = 0; i < crates.make.can; i++) must(s, 'craft', { id: mill, recipe: 'wooden_crate' });
  p = barnUpgradePlan(s);
  const row = p.goods.find((g) => g.item === 'wooden_crate');
  assert.deepEqual([row.missing, row.coming], [crates.missing, crates.make.can]);
  assert.equal(row.make === null, crates.make.can >= crates.missing, 'a second tap orders nothing twice');
  give(s, 'wooden_crate', 50);
  assert.equal(barnUpgradePlan(s).code, null);
  must(s, 'upgradeBarn', BIG);
});

test('only the farmers\' own strokes call the rule (every other intake of the rules is named here)', () => {
  const dir = new URL('../shared/rules/actions/', import.meta.url);
  const src = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
  const calls = (re) => Object.keys(src).filter((f) => re.test(src[f].replace(/^import[\s\S]*?from .*$/gm, ''))).sort();
  assert.deepEqual(calls(/\bautoSell\(/), ['animals.js', 'crafting.js', 'farming.js', 'trees.js']);
  // whoever adds an intake decides here whether it is a stroke of a farmer's own (then it calls autoSell) or not
  // (wagon.js, event.js: the season lane's purchase and rewards, no strokes)
  const known = ['animals.js', 'breeding.js', 'crafting.js', 'crates.js', 'event.js', 'farming.js', 'giant.js', 'market.js',
    'pen.js', 'pets.js', 'restoration.js', 'trees.js', 'wagon.js'];
  assert.deepEqual(calls(/\bintake\(/).filter((f) => !known.includes(f)), []);
});
