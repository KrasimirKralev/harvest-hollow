// Version 2, QA round 0 (0-12): a stroke that does nothing says what it was short of. A home with one hen that eats and one
// that is hungry, no feed and no coins, answered "everybody is tended": the first target spoke for all of them. Every stroke
// action had the same fault, whichever target came first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, SOFT } from '../shared/net/protocol.js';
import { makeCtx } from '../shared/rules/index.js';
import { planBatch, whyNone } from '../shared/rules/economy.js';
import { feedEverybody } from '../shared/rules/actions/animals.js';
import { tendHome } from '../public/js/ui/panels/animals.js';
import { machineView, refillView } from '../shared/rules/actions/machines.js';
import { farmAt, give, placeDef, allLand, run, must, idsOf, T0, HOUR, MIN } from './helpers/rules.js';

const YES = { confirm: ['BIG_SPEND'] };
const LATER = T0 + 24 * HOUR;
const ctxOf = (s, now = T0) => makeCtx(s, { now, pid: 'p1', cid: 'viewer', seq: 1, grace: 0 });
/** The Barn at its hard stop: nothing more goes in. */
const fill = (s) => { s.farm.inventory.pumpkin = 1_000_000; };
/** The answer for the two targets in both orders. */
const both = (s, type, ids, args = {}, now = T0) => [ids, [...ids].reverse()].map((x) => run(s, type, { ids: x, ...args }, { now }).code);

/** A Coop with two grown hens, the one at `eats` fed at `now`. */
function coop(eats, now = T0) {
  const s = farmAt(12);
  const home = placeDef(s, 'coop');
  for (let i = 0; i < 2; i++) must(s, 'buyAnimal', { def: 'chicken', adult: true, home, ...YES });
  const hens = idsOf(s, 'chicken');
  if (eats !== null) {
    give(s, 'chicken_feed', 1);
    must(s, 'tend', { id: hens[eats] }, { now });
    delete s.farm.inventory.chicken_feed;
  }
  return { s, home, hens };
}

test('one hen eats, one is hungry: the coins or the feed that are gone are the answer, whichever hen is first', () => {
  for (const eats of [0, 1]) {
    const { s, home, hens } = coop(eats);
    s.farm.wallet.coins = 0;
    for (const target of [{ id: home }, { ids: [home] }]) {
      assert.equal(run(s, 'tend', { ...target, buy: true }).code, ERR.NO_COINS);
      assert.equal(run(s, 'feed', { ...target, buy: true }).code, ERR.NO_COINS);
      assert.equal(run(s, 'tend', target).code, ERR.NO_ITEMS);
      assert.equal(run(s, 'feed', target).code, ERR.NO_ITEMS);
    }
    assert.equal(feedEverybody(s, ctxOf(s)).code, ERR.NO_COINS);
    // fed by hand after all: now everybody is tended, and that is said
    give(s, 'chicken_feed', 1);
    must(s, 'tend', { id: home });
    assert.equal(run(s, 'tend', { id: home, buy: true }).code, ERR.NOT_READY);
    assert.equal(run(s, 'feed', { id: home, buy: true }).code, ERR.NOT_HUNGRY);
    assert.equal(hens.length, 2);
  }
});

test('a product that has no room in the Barn is a full Barn, not "not ready"', () => {
  for (const eats of [0, 1]) {
    const { s, home, hens } = coop(eats);
    give(s, 'chicken_feed', 1);
    must(s, 'tend', { id: hens[1 - eats] }, { now: LATER });
    fill(s);
    for (const type of ['tend', 'collect']) assert.equal(run(s, type, { id: home }, { now: LATER + 1 }).code, ERR.STORAGE_FULL, type);
    // the Feed Cart, "Feed all" and the Farmhand look at the same animals
    s.farm.machines.feedcart = { tier: 3, by: 'p1', at: T0 };
    assert.equal(machineView(s, 'feedcart', ctxOf(s, LATER + 1), { buy: true }).run.code, ERR.STORAGE_FULL);
    assert.equal(feedEverybody(s, ctxOf(s, LATER + 1)).code, ERR.STORAGE_FULL);
    s.farm.relics.farmhand = { at: T0, by: 'p1' };
    assert.equal(run(s, 'farmhand', {}, { now: LATER + 1 }).code, ERR.STORAGE_FULL);
  }
  const { s } = coop(null);
  s.farm.relics.farmhand = { at: T0, by: 'p1' };
  must(s, 'farmhand', {});
  delete s.farm.relics.farmhand.d;
  assert.equal(run(s, 'farmhand', {}, { now: T0 + MIN }).code, ERR.NOT_READY, 'they eat: nobody to tend');
});

test('eggs wait before a full Barn and another hen is hungry: the sheet keeps its price and says the coins, in both orders', () => {
  for (const eats of [0, 1]) {
    const { s, home } = coop(eats);
    fill(s);
    s.farm.wallet.coins = 3;
    const view = tendHome(s, home, ctxOf(s, LATER));
    assert.deepEqual([view.code, view.hungry, view.coins, view.need], [ERR.NO_COINS, 1, 5, 2]);
    assert.equal(feedEverybody(s, ctxOf(s, LATER)).code, ERR.NO_COINS);
    assert.equal(run(s, 'tend', { id: home, buy: true }, { now: LATER }).code, ERR.NO_COINS);
    assert.equal(run(s, 'tend', { id: home }, { now: LATER }).code, ERR.NO_ITEMS);
    assert.equal(run(s, 'collect', { id: home }, { now: LATER }).code, ERR.STORAGE_FULL, 'who only collects hears of the Barn');
  }
});

test('the field: coins, room and Compost that are gone come before "taken", "growing" and "done already"', () => {
  const s = farmAt(20);
  const [a, b, c] = idsOf(s, 'plot');
  must(s, 'plant', { ids: [a], crop: 'wheat' });
  s.farm.wallet.coins = 0;
  assert.deepEqual(both(s, 'plant', [a, b], { crop: 'wheat' }), [ERR.NO_COINS, ERR.NO_COINS]);
  assert.deepEqual(both(s, 'sweep', [a, b], { crop: 'wheat' }), [ERR.NO_COINS, ERR.NO_COINS]);
  give(s, 'compost', 1);
  must(s, 'compost', { ids: [c] });
  assert.deepEqual(both(s, 'compost', [c, b]), [ERR.NO_ITEMS, ERR.NO_ITEMS]);
  s.farm.wallet.coins = 1000;
  must(s, 'plant', { ids: [b, c], crop: 'pumpkin', ...YES }, { now: LATER });
  give(s, 'fertilizer', 1);
  must(s, 'fertilize', { ids: [b] }, { now: LATER });
  assert.deepEqual(both(s, 'fertilize', [b, c], {}, LATER), [ERR.NO_ITEMS, ERR.NO_ITEMS]);
  fill(s);
  assert.deepEqual(both(s, 'harvest', [a, b], {}, LATER), [ERR.STORAGE_FULL, ERR.STORAGE_FULL]);
  assert.deepEqual(both(s, 'sweep', [a, b], { crop: 'same' }, LATER), [ERR.STORAGE_FULL, ERR.STORAGE_FULL]);
});

test('golden soil: a golden plot under the brush does not hide the coins the next one takes', () => {
  const s = farmAt(30, { coins: 10_000_000 });
  const [a, b] = idsOf(s, 'plot');
  for (let i = 0; i < 3; i++) must(s, 'enrichSoil', { id: a, ...YES });
  s.farm.wallet.coins = 0;
  assert.deepEqual(both(s, 'enrichSoil', [a, b]), [ERR.NO_COINS, ERR.NO_COINS]);
  assert.equal(run(s, 'enrichSoil', { id: a }).code, ERR.ALREADY_DONE);
});

test('workshops: a finished tray the Barn has no room for, by hand and by the Foreman', () => {
  const s = farmAt(20, { coins: 10_000_000 });
  allLand(s);
  const [mill, bakery] = ['mill', 'bakery'].map((d) => placeDef(s, d, YES));
  s.farm.machines.foreman = { tier: 3, by: 'p1', at: T0 };
  for (const [item, n] of [['wheat', 60], ['flour', 20], ['egg', 20]]) give(s, item, n);
  for (let i = 0; i < s.farm.objects[bakery].slots; i++) must(s, 'craft', { id: bakery, recipe: 'bread' });
  must(s, 'craft', { id: mill, recipe: 'flour' }, { now: LATER });
  for (const k of ['wheat', 'flour', 'egg']) delete s.farm.inventory[k];
  fill(s);
  assert.deepEqual(both(s, 'collectTray', [mill, bakery], {}, LATER + 1), [ERR.STORAGE_FULL, ERR.STORAGE_FULL]);
  assert.equal(refillView(s, bakery, ctxOf(s, LATER + 1)).code, ERR.STORAGE_FULL, 'not "every workshop is busy"');
  assert.equal(machineView(s, 'foreman', ctxOf(s, LATER + 1)).run.code, ERR.STORAGE_FULL);
  assert.equal(run(s, 'refill', { ids: [mill] }, { now: LATER + 1 }).code, ERR.NO_ITEMS);
});

test('the plan itself: who passes never changes, a question stays a question, equal reasons keep the first', () => {
  const plan = (codes) => planBatch(codes.map((_, i) => i), (i) => codes[i], SOFT);
  assert.deepEqual(plan([ERR.NOT_READY, null, ERR.NO_COINS]), { ok: [1], code: null });
  assert.deepEqual(plan([ERR.NO_ITEMS, ERR.RESERVED, null]), { ok: [], code: ERR.RESERVED });
  assert.deepEqual(plan([ERR.NOT_READY, ERR.EMPTY]), { ok: [], code: ERR.NOT_READY });
  assert.deepEqual(plan([ERR.STORAGE_FULL, ERR.NO_COINS]), { ok: [], code: ERR.STORAGE_FULL });
  assert.deepEqual(plan([]), { ok: [], code: null });
  assert.equal(whyNone(ERR.LOCKED, ERR.NOT_READY), ERR.LOCKED);
});
