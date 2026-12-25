// v2 (glitch 12): the Market's price list reads cached indexes. A stale price is worse than a slow one: after every act of
// a run, the cards of the played farm are those of a copy that carries no cache at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storyFarm } from './helpers/ui-panels.js';
import { run } from './helpers.js';
import * as M from '../public/js/ui/panels/model.js';
import { tabLive, levelLocked } from '../public/js/ui/panels/market.js';
import { GRID_VERSION } from '../shared/rules/grid-cache.js';

const NOW = 1_800_000_000_000;

test('the shop\'s cards after each act are those of a farm without a cache', () => {
  const { state: s } = storyFarm({ now: NOW });
  s.farm.wallet.coins = 5_000_000;
  const env = { now: NOW, pid: 'p1' };
  const same = (what) => {
    const fresh = structuredClone(s);
    assert.equal(fresh[GRID_VERSION], undefined, 'the copy carries no cache');
    for (const { id: tab } of M.STORE_TABS) {
      assert.deepEqual(M.storeCards(s, tab, env), M.storeCards(fresh, tab, env), `${what}: ${tab}`);
      assert.equal(tabLive(s, tab), M.storeCards(fresh, tab, {}).some((c) => !levelLocked(c, M.levelOf(fresh))) || tab === 'seeds' || tab === 'sell', `${what}: is ${tab} live`);
    }
  };
  same('at first');
  let done = 0;
  const spots = [];
  for (let z = 20; z < 44 && spots.length < 400; z++) for (let x = 20; x < 44; x++) spots.push([x, z]);
  for (const def of ['plot', 'picket_fence', 'apple_tree', 'plot', 'coop', 'plot', 'picket_fence']) {
    for (const [x, z] of spots) {
      const r = run(s, 'place', { def, x, z, rot: 0 }, { now: NOW });
      if (r.ok) { done++; break; }
    }
    same(`placed ${def}`);
  }
  assert.ok(done >= 4, `${done} things were placed`);
  const id = M.placedOf(s, 'picket_fence').at(-1) ?? M.placedOf(s, 'plot').at(-1);
  run(s, 'remove', { id }, { now: NOW });
  run(s, 'store', { id }, { now: NOW });
  same('one put away');
  for (const adult of [false, true]) { run(s, 'buyAnimal', { def: 'chicken', adult }, { now: NOW }); same('an animal bought'); }
  s.farm.xp *= 3;
  same('levels up');
});
