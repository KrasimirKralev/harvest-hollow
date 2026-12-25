// version 2, phase 2 (lane playui): the seed strip. Which seeds it offers and what the choice costs (ui/seed-picks.js),
// and what a pick does: one plot through plantWith, every empty plot in batches, a big spend asked once, the sweep's seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './ui-qa2-dom.js';
import { runAction, makeCtx } from '../shared/rules/index.js';
import { xpForLevel } from '../shared/content/index.js';
import { localTime } from '../shared/rules/calendar.js';
import { T0, makeFarm } from './helpers.js';
import { seedWindows, seedPicks, seedOffers, barePlots, plantCost, FEW } from '../public/js/ui/seed-picks.js';

const TZ = 'Europe/Sofia';
const at = (h, m = 0) => Date.UTC(2026, 11, 10, h - 2, m);          // 10 December, Sofia is UTC+2
const farm = (level, coins = 100_000) => {
  const s = makeFarm();
  s.meta.tz = TZ;
  s.farm.xp = xpForLevel(level);
  s.farm.wallet.coins = coins;
  return s;
};

test('the windows: an hour, this evening while it is worth it, the next morning; the nearest first', () => {
  const keys = (now) => seedWindows(now, TZ).map((w) => `${w.key} ${localTime(w.end, TZ).h}`);
  assert.deepEqual(keys(at(9)), ['hour 10', 'tonight 21', 'night 7']);
  assert.deepEqual(keys(at(19, 31)), ['hour 20', 'night 7'], 'an evening an hour away is the first choice already');
  assert.deepEqual(keys(at(1)), ['hour 2', 'night 7', 'tonight 21'], 'past midnight the morning comes first');
  assert.equal(seedWindows(at(5), TZ).at(-1).end - at(5), 26 * 3_600_000, 'a morning two hours away is no night');
});

test('best = the most coins one harvest leaves among the crops ripe by then; no crop twice; three choices', () => {
  const s = farm(29);
  for (const h of [1, 6, 9, 13, 18, 20, 23]) {
    const now = at(h);
    const all = seedOffers(s, 'p1', now);
    const { picks, few } = seedPicks(s, 'p1', now);
    assert.equal(few, false);
    assert.equal(picks.length, 3, `${h}:00`);
    assert.equal(new Set(picks.map((p) => p.crop)).size, 3);
    for (const w of seedWindows(now, TZ)) {
      const p = picks.find((x) => x.key === w.key);
      if (!p) continue;
      assert.ok(p.readyAt <= w.end);
      assert.equal(p.net, Math.max(...all.filter((o) => o.readyAt <= w.end).map((o) => o.net)), `${h}:00 ${w.key}`);
    }
    assert.deepEqual(picks.map((p) => p.readyAt), picks.map((p) => p.readyAt).sort((a, b) => a - b));
  }
  assert.equal(seedPicks(s, 'p1', at(9), { same: 'corn' }).same.crop, 'corn');
  assert.equal(seedPicks(farm(5), 'p1', at(9), { same: 'cabbage' }).same, null, 'a crop above the level is not offered again');
});

test('a new farm sees its few crops by name, no window and no "Same again"', () => {
  const { few, same, picks } = seedPicks(farm(1), 'p1', at(9), { same: 'wheat' });
  assert.equal(few, true);
  assert.equal(same, null);
  assert.ok(picks.length >= 1 && picks.length <= FEW);
  assert.ok(picks.every((p) => p.key === 'crop'));
});

test('the price of a choice is what the wallet pays: one crop, "Same again" plot by plot, seed packets first', () => {
  for (const crop of ['corn', null]) {
    const s = farm(12);
    const ids = barePlots(s);
    s.farm.objects[ids[0]].last = 'wheat';
    s.farm.objects[ids[1]].last = 'wheat';
    s.farm.seeds.corn = 3;
    const { coins, groups } = plantCost(s, 'p1', T0, ids, crop, 'corn');
    assert.equal(groups.reduce((n, g) => n + g.ids.length, 0), ids.length);
    assert.equal(groups.length, crop ? 1 : 2);
    let seq = 1;
    for (const g of groups) {
      const r = runAction(s, { type: 'plant', args: { ids: g.ids, crop: g.crop } }, makeCtx(s, { now: T0, pid: 'p1', cid: 'zz', seq: seq++, grace: 0 }));
      assert.ok(r.ok, r.code);
    }
    // (the wallet itself also takes in a first task's reward)
    assert.equal(ids.reduce((n, id) => n + (s.farm.objects[id].crop.paid ?? 0), 0), coins);
    assert.equal(barePlots(s).length, 0);
  }
});

async function rig({ level = 12, coins = 100_000, confirm = true } = {}) {
  const document = installDom();
  for (const [tag, id] of [['div', 'seed-tray'], ['nav', 'toolbar'], ['canvas', 'world']]) { const el = document.createElement(tag); el.id = id; document.body.append(el); }
  document.getElementById('seed-tray').hidden = true;
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  Object.assign(globalThis, { innerWidth: 390, innerHeight: 844 });
  const state = farm(level, coins);
  const calls = [];
  const store = { state, pid: 'p1', now: () => T0, subscribe() { return () => {}; }, on() { return () => {}; } };
  const controller = { input: 'touch', tool: { id: 'hand', crop: 'corn' }, on: () => () => {}, setTool: (...a) => calls.push(['tool', ...a]), setSweepSeed: (x) => calls.push(['sweep', x]),
    plantWith: (...a) => calls.push(['one', ...a]), do: (type, args) => { calls.push([type, args]); return { ok: true }; } };
  const view = { onFrame() {}, toScreen: () => ({ x: 100, y: 100, visible: true }) };
  const asked = [];
  const { createSeeds } = await import('../public/js/ui/seeds.js');
  const seeds = createSeeds({ store, controller, view, ui: { toast() {}, confirm: async (o) => { asked.push(o); return confirm; } } });
  const pop = document.body.querySelectorAll('.seed-pop').at(-1);
  const pick = async (sel) => { pop.querySelector(sel).click(); await new Promise((r) => setTimeout(r, 0)); };
  return { state, calls, asked, seeds, pop, pick };
}

test('a tap on an empty plot: a pick plants that plot and is what a sweep plants; "All seeds" is the full picker', async () => {
  const r = await rig();
  const id = barePlots(r.state)[0];
  const { x, z } = r.state.farm.objects[id];
  r.state.farm.objects[id].last = 'carrot';
  r.seeds.open({ id, x, z });
  assert.equal(r.pop.querySelector('[data-pick="same"]').dataset.crop, 'carrot', 'what grew on this plot');
  await r.pick('[data-pick="hour"]');
  const crop = r.calls.find((c) => c[0] === 'one')[1];
  assert.deepEqual(r.calls, [['sweep', crop], ['one', crop, id]]);
  assert.equal(r.seeds.isOpen, false);
  r.calls.length = 0;
  r.seeds.open({ id, x, z });
  await r.pick('[data-pick="same"]');
  assert.deepEqual(r.calls, [['sweep', 'same'], ['one', 'carrot', id]]);
  r.seeds.open({ id, x, z });
  await r.pick('[data-pick="all"]');
  assert.ok(r.pop.querySelectorAll('.sp-seed').length > 5, 'every seed');
  assert.equal(r.seeds.isOpen, true);
});

test('every empty plot at once: the whole price on the chip, one stroke a crop; a big spend asks once, and a no plants nothing', async () => {
  const r = await rig();
  r.seeds.open({ all: true });
  const chip = r.pop.querySelector('[data-pick="hour"]');
  const ids = barePlots(r.state);
  await r.pick('[data-pick="hour"]');
  assert.deepEqual(r.calls.find((c) => c[0] === 'plant')[1], { ids, crop: chip.dataset.crop });
  assert.equal(r.asked.length, 0);
  const poor = await rig({ coins: 2000, confirm: false });
  poor.seeds.open({ all: true });
  await poor.pick('[data-pick="night"]');
  assert.equal(poor.asked.length, 1);
  assert.ok(poor.asked[0].cost.coins > 1000);
  assert.ok(!poor.calls.some((c) => c[0] === 'plant'));
});
