// Version 2, M4: the supplies shelf (shared/rules/economy.js isSupply). Feed, Compost, Fertilizer, Wood, Planks and
// Wooden Crates never count toward the Barn, never overflow and never jam it; every unit of every item an older save
// had is still there after the boot, and nothing else about using them changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { live, SUPPLIES, CONTENT, MARKET } from '../shared/content/index.js';
import {
  available, barnCap, barnCount, canIntake, intake, isSupply, overflowOf, stockOf, suppliesCount, barnRoomMax,
} from '../shared/rules/economy.js';
import { Tx } from '../shared/rules/tx.js';
import { validateState } from '../shared/rules/state.js';
import { backfill, shelve } from '../server/migrations.js';
import { barnView } from '../public/js/ui/panels/model.js';
import { ERR } from '../shared/net/protocol.js';
import { farmAt, give, placeDef, allLand, evs, run, must, T0, HOUR } from './helpers/rules.js';
import { mulberry32, plain } from './helpers.js';

const BIG = { confirm: ['BIG_SPEND'] };

test('supplies: every feed and the six stores of the farm, nothing else', () => {
  assert.deepEqual([...SUPPLIES].sort(), ['compost', 'fertilizer', 'planks', 'wood', 'wooden_crate']);
  for (const f of live('feeds')) assert.ok(isSupply(f.id), f.id);
  const got = [...CONTENT.items.keys()].filter(isSupply).sort();
  assert.deepEqual(got, [...SUPPLIES, ...[...CONTENT.feeds.keys()]].sort());
  assert.equal(isSupply('wheat'), false);
  assert.equal(isSupply('nope'), false);
});

test('the Barn counts goods only; supplies never fill it, never overflow, and are used like before', () => {
  const s = farmAt(20);
  const cap = barnCap(s);
  give(s, 'wood', 500);
  give(s, 'chicken_feed', 300);
  give(s, 'wheat', 10);
  assert.equal(stockOf(s), 10);
  assert.equal(barnCount(s), 10);
  assert.equal(suppliesCount(s), 800);
  const tx = new Tx(s);
  intake(tx, 'wheat', cap + 30);                        // 40 above the capacity
  intake(tx, 'planks', 25);
  assert.equal(tx.events.filter((e) => e.e === 'overflowed').length, 1, 'planks never overflow');
  assert.equal(s.farm.inventory.planks, 25);
  assert.equal(stockOf(s), cap);
  assert.equal(overflowOf(s), 40);
  assert.deepEqual(validateState(s), []);
  // sold and used like any good
  must(s, 'sell', { item: 'planks', qty: 5 });
  assert.equal(available(s, 'planks'), 20);
  assert.equal(run(s, 'sell', { item: 'wood', qty: 490 }).code, ERR.RESERVED, 'Wood still keeps 20');
  assert.equal(run(s, 'sell', { item: 'chicken_feed', qty: 1 }).code, ERR.LOCKED, 'feed is still never sold');
});

test('a Barn full to its limit still takes supplies: a tray of planks, feed from the store', () => {
  const s = farmAt(20);
  allLand(s);
  const mill = placeDef(s, 'sawmill', BIG);
  const kitchen = placeDef(s, 'bakery', BIG);
  give(s, 'wood', 40);
  give(s, 'wheat', 40);
  give(s, 'flour', 40);
  give(s, 'egg', 40);
  must(s, 'craft', { id: mill, recipe: 'planks' });
  must(s, 'craft', { id: kitchen, recipe: 'bread' });
  s.farm.inventory.wheat = barnCap(s) - (stockOf(s) - s.farm.inventory.wheat);
  s.farm.overflow.wheat = barnRoomMax(s) - barnCap(s);
  assert.equal(canIntake(s), false);
  const before = available(s, 'planks');
  must(s, 'collectTray', { id: mill }, { now: T0 + 5 * HOUR });
  assert.ok(available(s, 'planks') > before);
  assert.equal(run(s, 'collectTray', { id: kitchen }, { now: T0 + 5 * HOUR }).code, ERR.STORAGE_FULL, 'bread waits');
  must(s, 'storeBuy', { item: 'chicken_feed', qty: 5 });
  assert.deepEqual(validateState(s), []);
});

test('an old save at boot: its supplies come off the count, the goods that waited move in, no unit is lost', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const rnd = mulberry32(seed);
    const s = farmAt(24, { seed });
    // the shape an older build left: the Barn full to capacity (supplies counted), the rest in the overflow, any mix
    const ids = [...CONTENT.items.values()].filter((i) => !i.retired).map((i) => i.id);
    let room = barnCap(s);
    for (const id of ids.sort(() => rnd() - 0.5)) {
      if (rnd() < 0.4) continue;
      const n = 1 + Math.floor(rnd() * 90);
      const inside = Math.min(room, n);
      if (inside > 0) s.farm.inventory[id] = inside;
      if (n > inside) s.farm.overflow[id] = n - inside;
      room -= inside;
    }
    delete s.farm.auto;
    delete s.farm.machines;
    const had = Object.fromEntries(ids.map((id) => [id, available(s, id)]));
    const filled = backfill(s, { now: T0 });
    assert.deepEqual(filled.sort(), ['farm.auto', 'farm.machines']);
    for (const id of ids) assert.equal(available(s, id), had[id], `${id} (seed ${seed})`);
    assert.equal(Object.keys(s.farm.overflow).filter(isSupply).length, 0);
    assert.ok(stockOf(s) <= barnCap(s));
    if (overflowOf(s) > 0) assert.equal(stockOf(s), barnCap(s), 'the overflow is only what is truly above');
    assert.deepEqual(validateState(s), []);
    const again = plain(s);
    assert.equal(shelve(s), false, 'the next boot changes nothing');
    assert.deepEqual(plain(s), again);
  }
});

test('a broken inventory is left for validateState to report, never "repaired"', () => {
  const s = farmAt(10);
  s.farm.overflow = { wood: -3 };
  const before = plain(s);
  shelve(s);
  assert.deepEqual(plain(s), before);
  assert.ok(validateState(s).length > 0);
});

test('the Barn panel counts like the rules (HUD, panel and rules show one number)', () => {
  const s = farmAt(20);
  give(s, 'wood', 200);
  give(s, 'wheat', 100);
  const v = barnView(s);
  assert.equal(v.used, barnCount(s));
  assert.equal(v.used, 100);
  assert.equal(v.over, overflowOf(s));
  assert.equal(v.supplies, 200);
  // (integration) Planks are a supply shown under Goods: "All" lists both, so its number is the groups' sum
  give(s, 'planks', 14);
  const w = barnView(s);
  assert.equal(w.used + w.supplies, w.groups.reduce((n, g) => n + g.n, 0));
  assert.ok(v.stacks.find((x) => x.id === 'wood').supply);
  assert.equal(v.hardCap, Math.floor((barnCap(s) * MARKET.barn.overflowMulBp) / 10_000));
});

test('a harvest into a full Barn still stops at twice the capacity, now of goods alone', () => {
  const s = farmAt(20);
  give(s, 'wood', 5000);
  const ids = Object.keys(s.farm.objects).filter((id) => s.farm.objects[id].def === 'plot').slice(0, 4);
  must(s, 'plant', { ids, crop: 'wheat' });
  s.farm.inventory.egg = barnCap(s);
  s.farm.overflow.egg = barnRoomMax(s) - barnCap(s) - 1;
  const r = must(s, 'harvest', { ids }, { now: T0 + 24 * HOUR });
  assert.equal(evs(r, 'harvested').length, 1, 'room for one more');
  assert.equal(run(s, 'harvest', { ids }, { now: T0 + 24 * HOUR }).code, ERR.STORAGE_FULL, 'the plot cut just now does not hide the full Barn');
  assert.equal(run(s, 'harvest', { ids: ids.slice(1) }, { now: T0 + 24 * HOUR }).code, ERR.STORAGE_FULL);
});
