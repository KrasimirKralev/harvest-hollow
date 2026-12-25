// A new farm's first Wheat and first Chicken Feed batch are ready in ten seconds (version 2, audit G5), and only those:
// what the page promises is what the server writes, a sweep still does what a harvest and a planting do, and a farm that
// has harvested before (every farm older than this build) keeps every one of its times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TUTORIAL, xpForLevel, cropOf, feedOf } from '../shared/content/index.js';
import { firstStepMs } from '../shared/rules/first-steps.js';
import { plantPreview } from '../shared/rules/actions/farming.js';
import { validateState } from '../shared/rules/state.js';
import { farmAt, must, idsOf, give, placeDef, T0, MIN } from './helpers/rules.js';
import { coopHarness, fakeClock, mulberry32, plain } from './helpers.js';
import { craftMs } from '../public/js/ui/panels/model.js';

const SEC = 1000;
const fresh = () => farmAt(1, { coins: 300 });
const clone = (s) => JSON.parse(JSON.stringify(s));
const crop = (s, id) => s.farm.objects[id].crop;

test('the first Wheat is ripe in ten seconds, every plot of it, until something was harvested', () => {
  const s = fresh();
  const plots = idsOf(s, 'plot');
  must(s, 'plant', { ids: plots.slice(0, 6), crop: 'wheat' });
  for (const id of plots.slice(0, 6)) assert.equal(crop(s, id).readyAt - T0, 10 * SEC);
  // the second handful, before any harvest, too
  must(s, 'plant', { ids: plots.slice(6, 9), crop: 'wheat' }, { now: T0 + 4 * SEC });
  assert.equal(crop(s, plots[7]).readyAt, T0 + 14 * SEC);
  // the first harvest ends it
  must(s, 'harvest', { ids: plots.slice(0, 6) }, { now: T0 + 11 * SEC });
  assert.equal(firstStepMs(s, 'wheat'), null);
  must(s, 'plant', { id: plots[0], crop: 'wheat' }, { now: T0 + 12 * SEC });
  assert.ok(crop(s, plots[0]).readyAt - T0 - 12 * SEC > cropOf('wheat').growMs / 2, 'its usual time');
  assert.deepEqual(validateState(s), []);
});

test('the clock in the seed picker is the clock the crop keeps, before and after the first harvest', () => {
  const s = fresh();
  const [a, b] = idsOf(s, 'plot');
  for (const now of [T0, T0 + MIN]) {
    const said = plantPreview(s, 'wheat', a, 'p1', now);
    must(s, 'plant', { id: a, crop: 'wheat' }, { now });
    assert.equal(crop(s, a).readyAt, said.readyAt);
    assert.equal(said.soonest, said.readyAt);
    must(s, 'harvest', { id: a }, { now: said.readyAt });
  }
  assert.ok(plantPreview(s, 'wheat', b, 'p1', T0).readyAt > T0 + 30 * SEC);
});

test('the first sweep harvests and plants again as a harvest and then a planting do', () => {
  const s = fresh();
  const plots = idsOf(s, 'plot').slice(0, 5);
  must(s, 'plant', { ids: plots, crop: 'wheat' });
  const now = T0 + 11 * SEC;
  const swept = clone(s);
  must(swept, 'sweep', { ids: plots, crop: 'same' }, { now });
  const two = clone(s);
  must(two, 'harvest', { ids: plots }, { now });
  must(two, 'plant', { ids: plots, crop: 'wheat' }, { now });
  for (const id of plots) {
    assert.deepEqual(crop(swept, id), crop(two, id));
    assert.ok(crop(swept, id).readyAt > now + 30 * SEC, 'the crop planted by the first sweep takes its usual time');
  }
});

test('the first Chicken Feed batch takes ten seconds, the one behind it and every later one its usual time', () => {
  const s = fresh();
  give(s, 'wheat', 12);
  const id = placeDef(s, 'feed_mill');
  const feed = feedOf('chicken_feed');
  assert.equal(craftMs(s, feed, T0), 10 * SEC, 'the panel says so');
  must(s, 'craft', { id, recipe: 'chicken_feed' });
  assert.equal(s.farm.objects[id].queue[0].e - T0, 10 * SEC);
  assert.ok(craftMs(s, feed, T0) >= feed.ms / 2);
  must(s, 'craft', { id, recipe: 'chicken_feed' });
  const [q0, q1] = s.farm.objects[id].queue;
  assert.equal(q1.s, q0.e);
  assert.ok(q1.e - q1.s >= feed.ms / 2);
  must(s, 'collectTray', { id }, { now: q1.e });
  assert.equal(s.farm.objects[id].queue.length, 0);
  assert.equal(firstStepMs(s, 'chicken_feed'), null);
});

test('only these two, only on a farm the coach still walks: a counter an old save lacks changes nothing', () => {
  const s = fresh();
  assert.equal(TUTORIAL.first.ms, 10 * SEC);
  assert.equal(firstStepMs(s, 'carrot'), null);
  assert.equal(firstStepMs(s, 'livestock_feed'), null);
  s.farm.xp = xpForLevel(TUTORIAL.retire.level) - 1;
  assert.equal(firstStepMs(s, 'wheat'), 10 * SEC);
  s.farm.xp = xpForLevel(TUTORIAL.retire.level);
  assert.equal(firstStepMs(s, 'wheat'), null);
  assert.equal(firstStepMs(s, 'chicken_feed'), null);
});

test('two farmers on their first minutes: each page shows what the server writes, whoever plants or cuts first', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const clock = fakeClock();
    const h = coopHarness({ seed, clock });
    const rnd = mulberry32(seed);
    const plots = idsOf(h.state, 'plot');
    for (let i = 0; i < 60; i++) {
      const c = rnd() < 0.5 ? h.a : h.b;
      const id = plots[Math.floor(rnd() * 8)];
      const o = c.store.state.farm.objects[id];
      if (!o.crop) c.store.act('plant', { id, crop: 'wheat' });
      else if (o.crop.readyAt <= clock.now()) {
        if (rnd() < 0.5) c.store.act('harvest', { id });
        else c.store.act('sweep', { ids: [id], crop: 'same' });
      }
      if (rnd() < 0.5) h.flush();
      clock.advance(Math.floor(rnd() * 5000));
    }
    h.flush();
    for (const c of [h.a, h.b]) assert.deepEqual(plain(c.store.state), plain(h.state), `seed ${seed}`);
    assert.deepEqual(validateState(h.state), []);
    assert.ok(h.state.farm.stats.cropsHarvested > 0);
  }
});
