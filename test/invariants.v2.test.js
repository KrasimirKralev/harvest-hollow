// The economy invariants fuzz (test/invariants.test.js) with the version 2 actions in the mix: "keep N, sell the rest"
// rules, the four machines, "Same again", the remembered layout, Fertilizer on everything and tend / feed that buy
// their feed; on an L29 farm whose Barn is nearly full, with rules set and machines of every tier. Same checks as the
// other fuzz files (key-reversed twin, classified events, round trips, validity, ledger, Barn), the two-client
// convergence, and counters that prove machines ran and rules sold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuzz, converge, startFarm, enableV2, V2_FUZZED } from './helpers/econ-fuzz.js';
import { give } from './helpers/rules.js';
import { T0 } from './helpers.js';
import { barnCap, stockOf } from '../shared/rules/economy.js';
import { itemOf } from '../shared/content/index.js';
import { ACTIONS } from '../shared/rules/index.js';

enableV2();

function start(seed) {
  const s = startFarm(seed, { level: 29, m1b: true });
  s.farm.wallet.coins = 30_000_000;
  const tier = (k) => 1 + ((seed + k) % 3);
  // one machine is left to buy
  const ids = ['tractor', 'feedcart', 'foreman', 'shaker'];
  ids.forEach((id, k) => { if (k !== seed % 4) s.farm.machines[id] = { tier: tier(k), by: k % 2 ? 'p1' : 'p2', at: T0 }; });
  for (const [k, item] of ['wheat', 'egg', 'corn', 'bread', 'milk', 'apple', 'carrot', 'strawberry'].entries()) {
    s.farm.auto[item] = { n: k * 2, by: k % 2 ? 'p1' : 'p2' };
  }
  give(s, 'fertilizer', 60);
  // hardly any feed, so `buy` has something to buy
  for (const f of Object.keys(s.farm.inventory)) if (itemOf(f).kind === 'feed') s.farm.inventory[f] = 1;
  // nearly full: some strokes overflow, some rules make the room
  give(s, 'cotton', Math.max(1, barnCap(s) - stockOf(s) - 15));
  return s;
}

test('version 2 fuzz: key order, classified events, round trips, validity and the economy invariants', () => {
  const seen = { auto: 0, runs: new Set(), bought: 0 };
  // count what the runs really did, through the registry the fuzz uses
  const accepted = fuzz({ seeds: [2, 3, 4, 5], steps: 130, start, roundTripEvery: 6, onOk: (type, args, r) => {
    for (const e of r.tx.events) {
      if (e.e === 'sold' && e.auto) seen.auto++;
      if (e.e === 'machineRun') seen.runs.add(e.id);
      if (e.e === 'purchased' && e.fed) seen.bought++;
    }
  } });
  for (const t of V2_FUZZED) assert.ok(ACTIONS[t], t);
  const never = V2_FUZZED.filter((t) => !accepted.has(t));
  assert.deepEqual(never, [], `version 2 actions never accepted: ${never.join(', ')}`);
  assert.deepEqual([...seen.runs].sort(), ['feedcart', 'foreman', 'shaker', 'tractor']);
  assert.ok(seen.auto > 10, `only ${seen.auto} automatic sales`);
  assert.ok(seen.bought > 0, 'tend never bought feed');
});

test('version 2 prediction == server: random interleavings of two clients through the engine converge', () => {
  converge({ seeds: [2, 3, 5], steps: 80, start });
});
