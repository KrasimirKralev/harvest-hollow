// Version 2, where three lanes meet in one gesture: the Hand's `sweep` (input) over plots with golden soil (season) on a
// farm with "keep N, sell the rest" rules (rules lane). Each lane tested its own part; these are the seams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateState } from '../shared/rules/state.js';
import { seedPrice, SAME } from '../shared/rules/actions/farming.js';
import { available, barnCount, barnRoomMax } from '../shared/rules/economy.js';
import { cropOf, liveAt } from '../shared/content/index.js';
import { farmAt, run, must, idsOf, evs, give, ledgerBalanced, T0, HOUR } from './helpers/rules.js';
import { mulberry32, plain } from './helpers.js';
import { converge, startFarm, enableSweep, enableV2 } from './helpers/econ-fuzz.js';
import { at, SEASON_FUZZED, seasonArgs } from './helpers/v2-season.js';

const LEVEL = 12;
const ripeCrop = (o, def, by = 'p1') => ({ def, plantedAt: T0 - 50 * HOUR, readyAt: T0 - 1, by, cycle: o.cycle, cut: 0 });

/** Ripe `def` on the first `n` plots. */
function ripe(n, def = 'wheat', opts = {}) {
  const s = farmAt(LEVEL, opts);
  const plots = idsOf(s, 'plot').slice(0, n);
  for (const id of plots) s.farm.objects[id].crop = ripeCrop(s.farm.objects[id], def);
  return { s, plots };
}

test('a sweep over a crop with a rule sells down to N, plants again, and never touches a good without one', () => {
  const { s, plots } = ripe(8);
  const start = s.farm.wallet.coins;
  give(s, 'wheat', 20);
  give(s, 'corn', 9);
  s.farm.auto = { wheat: { n: 5, by: 'p2' } };
  const r = must(s, 'sweep', { ids: plots, crop: SAME });
  assert.equal(available(s, 'wheat'), 5, 'the rule keeps five');
  assert.equal(available(s, 'corn'), 9);
  const sold = evs(r, 'sold');
  assert.equal(sold.length, 1);
  assert.deepEqual([sold[0].item, sold[0].auto, sold[0].by], ['wheat', true, 'p1']);
  assert.equal(sold[0].qty, 20 + evs(r, 'harvested').reduce((n, e) => n + e.qty, 0) - 5);
  assert.deepEqual(evs(r, 'swept').map((e) => [e.harvested, e.planted]), [[8, 8]]);
  assert.ok(ledgerBalanced(s, start));
  assert.deepEqual(validateState(s), []);
});

test('what the rule sold pays for the seeds, exactly as a harvest and then a planting by hand', () => {
  const { s, plots } = ripe(8, 'wheat', { coins: 0 });
  s.farm.auto = { wheat: { n: 0, by: 'p1' } };
  assert.ok(seedPrice(s, cropOf('wheat'), 'p1') > 0, 'wheat costs something');
  const hand = structuredClone(plain(s));
  const r = must(s, 'sweep', { ids: plots, crop: SAME });
  assert.ok(evs(r, 'swept')[0].planted > 0, 'the purse was empty before the sale');
  must(hand, 'harvest', { ids: plots });
  must(hand, 'plant', { ids: plots, crop: 'wheat' });
  assert.deepEqual(s.farm.wallet, hand.farm.wallet);
  assert.deepEqual(s.farm.objects, hand.farm.objects);
  assert.deepEqual(s.farm.inventory, hand.farm.inventory);
});

test('a full Barn: ruled goods come in and leave, the others wait on the plot, and a standing crop is never planted over', () => {
  const s = farmAt(LEVEL);
  const plots = idsOf(s, 'plot').slice(0, 10);
  plots.forEach((id, i) => { s.farm.objects[id].crop = ripeCrop(s.farm.objects[id], i % 2 ? 'wheat' : 'carrot'); });
  give(s, 'wheat', 40);
  give(s, 'corn', barnRoomMax(s) - barnCount(s));          // not one unit more fits
  s.farm.auto = { wheat: { n: 0, by: 'p1' } };              // ... until this sells the wheat
  const before = structuredClone(plain(s));
  const r = must(s, 'sweep', { ids: plots, crop: SAME });
  const cut = new Set(evs(r, 'harvested').map((e) => e.id));
  assert.ok(cut.size >= 5, 'the wheat has a rule: always room');
  const waits = plots.filter((id) => !cut.has(id));
  assert.ok(waits.length > 0, 'a carrot had no room');
  for (const id of waits) assert.deepEqual(s.farm.objects[id].crop, before.farm.objects[id].crop, 'it stands there, ripe');
  assert.equal(evs(r, 'planted').filter((e) => waits.includes(e.id)).length, 0);
  assert.equal(evs(r, 'swept')[0].full, waits.length);
  assert.deepEqual(validateState(s), []);
});

test('property: sweep == harvest, then plant, with golden soil in the field and rules on the Barn (random farms)', () => {
  let doubled = 0;
  let auto = 0;
  let both = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const rnd = mulberry32(seed * 77);
    const crops = liveAt('crops', LEVEL).map((c) => c.id);
    const pick = (l) => l[Math.floor(rnd() * l.length)];
    const s = farmAt(LEVEL, { coins: rnd() < 0.4 ? Math.floor(rnd() * 300) : 1_000_000 });
    const plots = idsOf(s, 'plot');
    for (const id of plots) {
      const o = s.farm.objects[id];
      if (rnd() < 0.7) o.soil = 1 + Math.floor(rnd() * 3);
      if (rnd() < 0.3) o.compost = true;
      if (rnd() < 0.7) o.crop = ripeCrop(o, pick(crops), pick(['p1', 'p2']));
      o.cycle = Math.floor(rnd() * 50);
      if (o.crop) o.crop.cycle = o.cycle;
    }
    for (const c of crops) if (rnd() < 0.4) s.farm.auto[c] = { n: Math.floor(rnd() * 12), by: pick(['p1', 'p2']) };
    if (rnd() < 0.3) give(s, pick(crops), barnRoomMax(s) - Math.floor(rnd() * 30));
    const ids = plots.filter(() => rnd() < 0.8);
    if (!ids.length) continue;
    const crop = pick(crops);
    const hand = structuredClone(plain(s));
    const h = run(hand, 'harvest', { ids });
    const p = run(hand, 'plant', { ids, crop });
    const w = run(s, 'sweep', { ids, crop });
    assert.equal(w.ok, h.ok || p.ok, `seed ${seed}: ${w.code} / ${h.code} ${p.code}`);
    if (!w.ok) continue;
    if (h.ok && p.ok) both++;
    for (const k of ['objects', 'wallet', 'inventory', 'overflow', 'seeds', 'xp', 'xpFrac', 'stats']) {
      assert.deepEqual(s.farm[k], hand.farm[k], `seed ${seed}: ${k}`);
    }
    doubled += evs(w, 'harvested').filter((e) => e.soil).length;
    auto += evs(w, 'sold').length;
    assert.deepEqual(validateState(s), [], `seed ${seed}`);
  }
  assert.ok(both > 40 && doubled > 5 && auto > 20, `${both} fields with both halves, ${doubled} doubled crops, ${auto} sales`);
});

test('two phones in December with everything of version 2 in the mix: prediction and server agree', () => {
  enableV2(true);
  enableSweep(true);
  try {
    const start = (seed) => {
      const s = startFarm(seed, { level: 25 });
      s.farm.wallet.coins += 4_000_000;
      s.farm.event = { ...s.farm.event, id: 'winter_lights', y: 2026, n: 100, day: 0 };
      s.farm.auto = { wheat: { n: 5, by: 'p1' }, egg: { n: 3, by: 'p2' } };
      for (const id of ['tractor', 'feedcart', 'foreman', 'shaker']) s.farm.machines[id] = { tier: 2, by: 'p1', at: T0 };
      idsOf(s, 'plot').forEach((id, i) => { if (i % 3) s.farm.objects[id].soil = 1 + (i % 3); });
      return s;
    };
    const goals = { goalsAction(rnd, s, now) {
      const type = SEASON_FUZZED[Math.floor(rnd() * SEASON_FUZZED.length)];
      return [type, seasonArgs(type, rnd, s, now)];
    } };
    converge({ seeds: [2, 7, 11, 19], steps: 110, start, goals, t0: at(2026, 12, 20) });
  } finally {
    enableV2(false);
    enableSweep(false);
  }
});
