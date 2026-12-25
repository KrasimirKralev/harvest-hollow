// Version 2, mechanic M5: golden soil and the prized crop you can see (shared/rules/prized.js, farming.js enrichSoil).
// What the field shows is what the harvest gives, over 10,000 seeded rolls with Compost, the Lucky Clover, the ladybugs,
// the Grower perk and every soil; a farm without soil harvests exactly what version 1 gave (pinned on its code).
import test from 'node:test';
import assert from 'node:assert/strict';
import { T0, must, run } from './helpers.js';
import { farmAt, freeSpot } from './helpers/rules-goals.js';
import { cropOf, defOf, GROWTH, cloneTables, validateContent, xpForLevel } from '../shared/content/index.js';
import { makeCtx } from '../shared/rules/index.js';
import { harvestOf, soilNext, soilPlan } from '../shared/rules/actions/farming.js';
import { giantYield } from '../shared/rules/actions/giant.js';
import { memoryRows } from '../shared/rules/actions/memory.js';
import { prizedAt } from '../shared/rules/prized.js';
import { validateState } from '../shared/rules/state.js';

const CROPS = ['wheat', 'corn', 'carrot', 'pumpkin', 'strawberry', 'tomato', 'cabbage', 'raspberry'];

/** An empty farm with the switches of a roll. */
function field({ clover = false, ladybugs = false, stars = 0, perk = false, level = 29 } = {}) {
  const s = farmAt(level);
  if (clover) s.farm.relics = { ...s.farm.relics, lucky_clover: { at: T0, by: 'p1' } };
  if (ladybugs) s.farm.powerups = { ...s.farm.powerups, ladybugs: { at: T0, until: T0 + 3_600_000, by: 'p1' } };
  if (stars) for (const c of CROPS) s.farm.mastery[c] = cropOf(c).mastery[stars - 1];
  if (perk) s.players.p1.perks = { t: { grower: 5 }, r: null };
  s.farm.objects = {};
  return { s };
}
/** Lay one ripe plot into the state (setup only) and return its id. */
function ripe(s, id, cycle, crop, o = {}, c = {}) {
  s.farm.objects[id] = { def: 'plot', x: 30, z: 30, rot: 0, placedAt: T0, by: 'sys', cycle, ...o,
    crop: { def: crop, plantedAt: T0 - 86_400_000, readyAt: T0 - 1000, by: 'p2', cycle, cut: 0, ...c } };
  return id;
}
const ctxOf = (s, pid = 'p1') => makeCtx(s, { now: T0, pid, cid: 'tstcid', seq: 1 });

/** FNV-1a over the outcomes: one number for a table of harvests. */
function digest(rows) {
  let h = 0x811c9dc5;
  for (const v of rows.flat()) { h ^= Number(v) & 0xffff; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}
const VARIANTS = {
  plain: {}, compost: { o: { compost: true } }, clover: { f: { clover: true } },
  all: { f: { clover: true, ladybugs: true, stars: 4, perk: true }, o: { compost: true } },
  perk: { f: { perk: true, stars: 2 }, o: { compost: true } }, golden: { c: { golden: true } },
  fert: { f: { stars: 3 }, o: { compost: true }, c: { fert: 'p1' } },
};
function table({ f = {}, o = {}, c = {} }, n = 400) {
  const { s } = field(f);
  const rows = [];
  for (let i = 0; i < n; i++) {
    const id = ripe(s, `home.${i % 6}.${i % 7}`, i, CROPS[i % CROPS.length], o, c);
    const h = harvestOf(s, id, ctxOf(s));
    rows.push([h.qty, h.bonus, h.ribbon, h.lady === true]);
  }
  return rows;
}
function giantTable() {
  const { s } = field({ clover: true, stars: 2 });
  const rows = [];
  for (let k = 0; k < 40; k++) {
    s.farm.objects = {};
    for (let i = 0; i < 9; i++) ripe(s, `g.${k}${i}`, k, 'pumpkin', { compost: true, x: 30 + (i % 3), z: 30 + Math.floor(i / 3) }, { giant: `g.${k}0` });
    rows.push(...giantYield(s, `g.${k}0`, ctxOf(s)).map((x) => [x.qty, x.ribbon]));
  }
  return rows;
}

// taken from version 1's farming.js and giant.js (commit 0ff1ca0) before the roll moved to prized.js
const V1 = { plain: 'e2786a25', compost: '158a84da', clover: '6fa776f8', all: '477ddf7', perk: '8d9281d2',
  golden: '14239005', fert: '7c362b42', giant: '861adafb' };

test('without soil every harvest is what version 1 gave: pinned on its code', () => {
  const got = Object.fromEntries(Object.entries(VARIANTS).map(([k, v]) => [k, digest(table(v))]));
  got.giant = digest(giantTable());
  assert.deepEqual(got, V1);
});

test('what the field shows is what the harvest gives: 10,000 seeded rolls in every mix', () => {
  const mixes = [
    {}, { o: { compost: true } }, { f: { clover: true } }, { f: { ladybugs: true } },
    { f: { clover: true, ladybugs: true }, o: { compost: true } },
    { f: { clover: true, ladybugs: true, stars: 4, perk: true }, o: { compost: true } },
    { f: { perk: true, stars: 2 }, o: { compost: true } }, { c: { golden: true } },
    { f: { clover: true, ladybugs: true }, o: { compost: true }, c: { fert: 'p1' } },
    { f: { stars: 1 }, o: { compost: true } },
  ];
  const count = { shown: 0, soil: 0, ribbon: 0, perkOnly: 0, rolls: 0 };
  for (const [m, { f = {}, o = {}, c = {} }] of mixes.entries()) {
    const { s } = field(f);
    for (let i = 0; i < 1000; i++) {
      const soil = i % 4;
      const cycle = m * 1000 + i;
      const crop = CROPS[i % CROPS.length];
      const id = ripe(s, `home.${i % 6}.${i % 7}`, cycle, crop, { ...o, ...(soil ? { soil } : {}) }, c);
      const field0 = prizedAt(s, id);
      const units = {};
      for (const pid of ['p1', 'p2']) {
        const h = harvestOf(s, id, ctxOf(s, pid));
        const mine = prizedAt(s, id, pid);
        // each farmer's own question is answered exactly
        assert.deepEqual([h.ribbon, h.soil === true], [mine !== null, mine === 'soil'], `${m}/${i} ${pid}`);
        // and what the field shows holds for both; only the Grower perk may add a ribbon it did not show
        if (field0) assert.equal(mine, field0);
        else if (mine) {
          assert.ok(f.perk && pid === 'p1' && mine === 'ribbon', `${m}/${i}: an unannounced ribbon`);
          count.perkOnly++;
        }
        units[pid] = h;
      }
      if (!f.perk) assert.equal(units.p1.ribbon, field0 !== null);
      count.rolls++;
      if (field0) count.shown++;
      if (field0 === 'soil') count.soil++;
      if (field0 === 'ribbon') count.ribbon++;
    }
  }
  assert.equal(count.rolls, 10_000);
  assert.ok(count.soil > 450 && count.soil < 750, `soil ribbons ${count.soil} of 7,500 rolls at 4, 8 and 12 %`);
  assert.ok(count.perkOnly > 0, 'the perk had its chance');
});

test('golden soil adds its points on top of the 24 % cap, and only its own ribbons double the base yield', () => {
  const { s } = field({ stars: 4, perk: true, level: 40 });     // Compost at its cap for p1
  const n = 4000;
  const seen = { 0: { soil: 0, ribbon: 0 }, 3: { soil: 0, ribbon: 0 } };
  for (let i = 0; i < n; i++) {
    const base = {};
    for (const soil of [0, 3]) {
      const id = ripe(s, `home.1.${i % 5}`, i, 'pumpkin', { compost: true, ...(soil ? { soil } : {}) });
      const h = harvestOf(s, id, ctxOf(s));
      base[soil] = h;
      if (h.soil) seen[soil].soil++; else if (h.ribbon) seen[soil].ribbon++;
    }
    // gold never costs a unit; a ribbon Compost gives keeps its one unit; the soil's gives the yield (2) again
    const up = base[3].qty - base[0].qty;
    if (base[0].ribbon && !base[3].soil) assert.equal(up, 0);
    else if (base[3].soil) assert.equal(up, base[0].ribbon ? 1 : 2);
    assert.ok(up >= 0);
  }
  const share = (x) => x / n;
  assert.ok(Math.abs(share(seen[0].ribbon) - 0.24) < 0.03, `Compost ${share(seen[0].ribbon)}`);
  assert.equal(seen[0].soil, 0);
  assert.ok(Math.abs(share(seen[3].soil) - 0.12) < 0.025, `soil ${share(seen[3].soil)}`);
});

test('a Golden Seed always has its ribbon and golden soil only betters it; a Giant reads its nine plots the same way', () => {
  const { s } = field();
  const kinds = new Set();
  for (let i = 0; i < 300; i++) kinds.add(prizedAt(s, ripe(s, 'home.0.0', i, 'corn', { soil: 3 }, { golden: true })));
  assert.deepEqual([...kinds].sort(), ['ribbon', 'soil']);
  s.farm.objects = {};
  for (let i = 0; i < 9; i++) ripe(s, `g.0${i}`, 4, 'pumpkin', { compost: true, soil: 3, x: 30 + (i % 3), z: 30 + Math.floor(i / 3) }, { giant: 'g.00' });
  for (const x of giantYield(s, 'g.00')) {
    const kind = prizedAt(s, x.id);
    assert.equal(x.ribbon, kind !== null);
    assert.equal(x.qty, 6 + (kind === 'soil' ? 2 : kind ? 1 : 0));
  }
  assert.equal(prizedAt(s, 'none.1.0'), null);
  s.farm.objects['g.00'].crop = null;
  assert.equal(prizedAt(s, 'g.00'), null);
});

test('enrichSoil: one tier a plot a stroke, by level, as far as the coins go; the plot keeps what it cost', () => {
  const s = farmAt(15, { coins: 9000 });
  s.farm.wallet.coins = 9000;
  const ids = Object.keys(s.farm.objects).filter((id) => s.farm.objects[id].def === 'plot').sort().slice(0, 3);
  assert.deepEqual(soilNext(s.farm.objects[ids[0]]), { tier: 1, unlock: 15, coins: 4000, ribbonBp: 400 });
  assert.deepEqual(soilPlan(s, ids), { ok: ids.slice(0, 2), code: null, coins: 8000, whole: 12_000 });
  assert.equal(run(s, 'enrichSoil', { ids }).code, 'BIG_SPEND');
  const paid = s.farm.objects[ids[0]].paid?.coins ?? 0;
  const r = must(s, 'enrichSoil', { ids, confirm: ['BIG_SPEND'] });
  assert.equal(s.farm.wallet.coins, 1000);
  assert.deepEqual(ids.map((id) => s.farm.objects[id].soil), [1, 1, undefined]);
  assert.equal(s.farm.objects[ids[0]].paid.coins, paid + 4000);
  assert.deepEqual(r.tx.events.filter((e) => e.e === 'enriched').map((e) => [e.id, e.soil, e.coins]),
    [[ids[0], 1, 4000], [ids[1], 1, 4000]]);
  assert.deepEqual(r.tx.events.filter((e) => e.e === 'bigSpend').map((e) => [e.what, e.coins, e.n]), [['soil', 8000, 2]]);
  const rows = Object.values(s.farm.feed.rows).filter((x) => x.k === 'soil');
  assert.deepEqual(rows.map((x) => [x.q, x.c]), [[2, 8000]], 'one line for the stroke');
  // the second tier waits for level 20, the third for 25; gold is the end
  s.farm.wallet.coins = 1_000_000;
  assert.equal(run(s, 'enrichSoil', { id: ids[0] }).code, 'LOCKED');
  s.farm.xp = xpForLevel(20);
  must(s, 'enrichSoil', { id: ids[0] });
  assert.equal(run(s, 'enrichSoil', { id: ids[0] }).code, 'LOCKED');
  s.farm.xp = xpForLevel(25);
  must(s, 'enrichSoil', { id: ids[0] });
  assert.equal(s.farm.objects[ids[0]].soil, 3);
  assert.equal(s.farm.objects[ids[0]].paid.coins, paid + 52_000);
  assert.equal(run(s, 'enrichSoil', { id: ids[0] }).code, 'ALREADY_DONE');
  assert.equal(run(s, 'enrichSoil', { id: 'none.1.0' }).code, 'NOT_FOUND');
  assert.equal(run(s, 'enrichSoil', {}).code, 'BAD_ARGS');
  s.farm.wallet.coins = 100;
  assert.equal(run(s, 'enrichSoil', { id: ids[2] }).code, 'NO_COINS');
  assert.deepEqual(validateState(s), []);
});

test('golden soil stays with its plot: through a harvest, a move and a sale taken back; a sale pays half of it', () => {
  const s = farmAt(25);
  s.farm.wallet.coins = 1_000_000;
  const id = Object.keys(s.farm.objects).filter((x) => s.farm.objects[x].def === 'plot').sort()[0];
  for (let i = 0; i < 3; i++) must(s, 'enrichSoil', { id });
  must(s, 'plant', { id, crop: 'wheat' });
  must(s, 'harvest', { id }, { now: T0 + 120_000 });
  assert.equal(s.farm.objects[id].soil, 3);
  const [x, z] = freeSpot(s, defOf('plot'));
  must(s, 'move', { id, x, z, rot: 0 }, { now: T0 + 121_000 });
  assert.deepEqual([s.farm.objects[id].x, s.farm.objects[id].z, s.farm.objects[id].soil], [x, z, 3]);
  const coins = s.farm.wallet.coins;
  must(s, 'sellObject', { id }, { now: T0 + 122_000 });
  assert.equal(s.farm.wallet.coins - coins, 26_000);
  must(s, 'restore', { id }, { now: T0 + 123_000 });
  assert.equal(s.farm.objects[id].soil, 3);
  assert.equal(s.farm.wallet.coins, coins);
  assert.deepEqual(validateState(s), []);
  for (const bad of [0, 4, 1.5, true]) {
    s.farm.objects[id].soil = bad;
    assert.equal(validateState(s).length, 1, String(bad));
  }
});

test('a prized crop the partner planted is a page in the Memory Book, for both, at most one a week', () => {
  const s = farmAt(25);
  const plots = Object.keys(s.farm.objects).filter((x) => s.farm.objects[x].def === 'plot').sort();
  const page = () => memoryRows(s).filter((r) => r.k === 'prizedCrop');
  const grow = (id, by, now) => {
    const o = s.farm.objects[id];
    o.crop = { def: 'pumpkin', plantedAt: now - 86_400_000, readyAt: now - 1000, by, cycle: o.cycle, cut: 0, golden: true };
  };
  grow(plots[0], 'p1', T0);
  must(s, 'harvest', { id: plots[0] });
  assert.equal(page().length, 0, 'my own planting is no page');
  grow(plots[0], 'p2', T0);
  grow(plots[1], 'p2', T0);
  must(s, 'harvest', { ids: plots.slice(0, 2) });
  assert.deepEqual(page().map((r) => [r.by, r.ref]), [['p1', 'pumpkin']], 'one page for the stroke');
  const later = T0 + 6 * 86_400_000;
  grow(plots[0], 'p1', later);
  must(s, 'harvest', { id: plots[0] }, { now: later, pid: 'p2' });
  assert.equal(page().length, 1);
  const week = T0 + 8 * 86_400_000;
  grow(plots[0], 'p1', week);
  must(s, 'harvest', { id: plots[0] }, { now: week, pid: 'p2' });
  assert.deepEqual(page().map((r) => r.by), ['p2', 'p1']);
  assert.equal(s.farm.stats.memoryPages, memoryRows(s).length - 2, 'the Our Story ribbon counts neither of them');
  assert.deepEqual(validateState(s), []);
});

test('content: golden soil only gets dearer, later and better', () => {
  assert.equal(GROWTH.soil.tiers.reduce((n, t) => n + t.coins, 0), 52_000);
  for (const mutate of [(S) => { S.tiers[1].coins = 4000; }, (S) => { S.tiers[2].unlock = 20; }, (S) => { S.tiers[2].ribbonBp = 9000; }]) {
    const t = cloneTables();
    mutate(t.rules.GROWTH.soil);
    assert.deepEqual(validateContent(t), ['GROWTH.soil']);
  }
});
