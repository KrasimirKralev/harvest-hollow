// Version 2, M3: the Machine Shed (shared/rules/actions/machines.js). The promise of the lane: A MACHINE CHANGES TAPS,
// NEVER YIELDS. The property test runs each machine on one copy of a farm and the same chores by hand, stroke by
// stroke, on another, and compares the whole farm: goods, coins, XP, stars, ledger, feed, quests, every timer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MACHINES, machineOf, defOf, cropOf, xpForLevel, CONTENT, itemOf } from '../shared/content/index.js';
import { runAction, makeCtx, SERVER_GRACE_MS } from '../shared/rules/index.js';
import { available, barnCap, levelOf, MAX_BATCH, stockOf } from '../shared/rules/economy.js';
import { machineView, machineReach, refillView, reservedOf, shedView, lastMade } from '../shared/rules/actions/machines.js';
import { feedEverybody } from '../shared/rules/actions/animals.js';
import { spreadView, FERTILIZER } from '../shared/rules/actions/farming.js';
import { validateState } from '../shared/rules/state.js';
import { ERR } from '../shared/net/protocol.js';
import { startFarm, randomAction, enableV2 } from './helpers/econ-fuzz.js';
import { farmAt, give, placeDef, allLand, evs, run, must, idsOf, obj, T0, HOUR, MIN } from './helpers/rules.js';
import { mulberry32, plain } from './helpers.js';
import { at } from './helpers/v2-season.js';
import { flakeXp } from '../shared/rules/event-view.js';

const BIG = { confirm: ['BIG_SPEND'] };
const GO = { confirm: ['BIG_SPEND', 'RESERVED'] };
const own = (s, id, tier = 3) => { s.farm.machines[id] = { ...(s.farm.machines[id] ?? {}), tier, by: 'p1', at: T0 }; };
const ctxOf = (s, now = T0, pid = 'p1') => makeCtx(s, { now, pid, cid: 'viewer', seq: 1, grace: SERVER_GRACE_MS });
const chunks = (ids) => { const out = []; for (let i = 0; i < ids.length; i += MAX_BATCH) out.push(ids.slice(i, i + MAX_BATCH)); return out; };

// ---- the property: a run == the same chores by hand ----------------------------------------------------------------------

/** The chores of a run done by hand on `s`: only the farmers' own actions, never the machine code's functions. */
function byHand(s, id, view, opts, o) {
  const go = (type, args) => {
    const r = runAction(s, { type, args }, makeCtx(s, { ...o, seq: ++o.seq }));
    if (!r.ok) assert.notEqual(r.code, 'INTERNAL', `${type}: ${r.err?.stack}`);
    return r;
  };
  const before = plain(s.farm.objects);
  const layout = plain(s.farm.machines.tractor?.layout ?? {});
  if (id === 'tractor') {
    // by hand is a pull over the field (`sweep`): harvested and planted in one stroke, one crop a stroke
    const want = (x) => {
      const same = before[x].crop?.def ?? before[x].last;
      return (opts.crop ?? 'same') === 'same' ? same : opts.crop === 'layout' ? layout[x] ?? same : opts.crop;
    };
    const pulls = opts.crop === 'layout' ? [...new Set(view.ids.map(want))].map((c) => [c, view.ids.filter((x) => want(x) === c)])
      : [[opts.crop ?? 'same', view.ids]];
    for (const [crop, all] of pulls) for (const ids of chunks(all)) go('sweep', { ids, crop });
  } else if (id === 'feedcart') {
    go('tend', { ids: view.ids, ...(opts.buy ? { buy: true } : {}), ...(opts.confirm ? { confirm: opts.confirm } : {}) });
  } else if (id === 'shaker') {
    for (const ids of chunks(view.ids)) go('harvestTree', { ids });
  } else {
    const trays = view.rows.filter((r) => view.ids.includes(r.id) && (r.tray > 0 || r.compost > 0)).map((r) => r.id);
    if (trays.length) go('collectTray', { ids: trays });
    // one of each, round after round, sparing what is kept or reserved: what a careful farmer would do
    const queued = new Map();
    for (let more = true; more;) {
      more = false;
      for (const r of view.rows.filter((x) => view.ids.includes(x.id))) {
        if ((queued.get(r.id) ?? 0) >= r.queue) continue;
        const res = go('craft', { id: r.id, recipe: r.recipe });
        queued.set(r.id, (queued.get(r.id) ?? 0) + 1);
        more = res.ok || more;
      }
    }
  }
}

/** Everything of the farm except the version counter, which a run bumps nowhere here. */
const same = (a, b, what) => assert.deepEqual(plain(a), plain(b), what);

test('property: every machine, every tier, on random farms: the whole farm ends exactly as by hand', () => {
  machinesLikeHands({ seeds: [2, 4, 6, 8, 12] });
});

test('property: the same in December, with Winter Lights open and golden soil in the field', () => {
  // a run settles stroke by stroke, so its snowflakes must come out as those of the strokes by hand (day's cap included)
  const flakes = machinesLikeHands({ seeds: [2, 4, 6], t0: at(2026, 12, 20), december: true });
  assert.ok(flakes > 0, 'no run earned a snowflake: the comparison is empty');
});

/** Both tests above; returns the snowflakes the machine runs earned. */
function machinesLikeHands({ seeds, t0 = T0, december = false }) {
  enableV2(false);                                     // random farms out of ordinary play
  const ran = Object.fromEntries(MACHINES.map((m) => [m.id, 0]));
  const gains = { xp: 0, combo: 0, goods: 0, coins: 0, levelUps: 0, auto: 0 };
  let flakes = 0;
  for (const seed of seeds) {
    const rnd = mulberry32(seed * 31);
    const s = startFarm(seed, { level: 24 + (seed % 3), m1b: true });
    s.farm.wallet.coins = 2_000_000;
    s.farm.auto = { egg: { n: 5, by: 'p1' }, wheat: { n: 10, by: 'p2' }, bread: { n: 0, by: 'p1' } };
    give(s, 'fertilizer', 10);
    if (december) {
      s.farm.event = { ...s.farm.event, id: 'winter_lights', y: 2026 };
      idsOf(s, 'plot').forEach((id, i) => { if (i % 4) s.farm.objects[id].soil = i % 4; });
    }
    let now = t0;
    let seq = 0;
    let recent = [];
    let last = null;
    for (let i = 0; i < 90; i++) {
      now += Math.floor(rnd() * 20 * MIN);
      const [type, args] = randomAction(rnd, s, recent, now, last);
      const r = runAction(s, { type, args }, makeCtx(s, { now, pid: rnd() < 0.5 ? 'p1' : 'p2', cid: 'play01', seq: ++seq, grace: 250 }));
      if (r.ok) { last = type; recent = r.tx.events.map((e) => e.id).filter(Boolean); }
      if (i % 9 !== 8) continue;
      // now and then right before a level-up, so the Bloom happens in the middle of a run
      if (i % 27 === 26) s.farm.xp = xpForLevel(levelOf(s) + 1) - 1;
      const at = now + Math.floor(rnd() * 5) * HOUR;
      for (const m of MACHINES) {
        const tier = 1 + Math.floor(rnd() * 3);
        const crop = m.id !== 'tractor' ? {} : [{}, { crop: 'same' }, { crop: 'wheat' }, { crop: 'layout' }][Math.floor(rnd() * (tier > 1 ? 4 : 3))];
        const opts = { ...crop, ...(m.id === 'feedcart' ? { ...(rnd() < 0.5 ? { buy: true } : {}), ...GO } : {}) };
        own(s, m.id, tier);
        if (opts.crop === 'layout' && !s.farm.machines.tractor.layout) {
          const l = run(s, 'rememberLayout', {}, { now: at });
          if (!l.ok) continue;
        }
        const pid = rnd() < 0.5 ? 'p1' : 'p2';
        if (december) s.farm.event.frac = { p1: flakeXp(s) - 9, p2: flakeXp(s) - 9 };     // a flake is near
        const machine = structuredClone(plain(s));
        const hand = structuredClone(plain(s));
        const view = { ...machineView(s, m.id, ctxOf(s, at, pid), opts).run, xp: s.farm.xp };
        // half of the runs with the partner busy beside them: the Together Combo's XP and meter are per stroke too
        const ext = rnd() < 0.5 ? { online: ['p1', 'p2'], recent: { [pid === 'p1' ? 'p2' : 'p1']: { harvest: 4 } } } : {};
        const o = { now: at, pid, cid: 'machin', seq: 1000, grace: SERVER_GRACE_MS, ext };
        const res = runAction(machine, { type: 'runMachine', args: { id: m.id, ...opts } }, makeCtx(machine, o));
        assert.equal(res.ok ? null : res.code, view.code, `${m.id}: the preview says whether it can run ${res.err?.stack ?? ''}`);
        if (!res.ok) continue;
        byHand(hand, m.id, view, opts, { ...o, seq: 5000 });
        // what a planting stroke's object ids or the action's own number leave in the state: nothing, so it is all equal
        same(machine, hand, `seed ${seed} step ${i}: ${m.id} tier ${tier} ${JSON.stringify(opts)}`);
        assert.deepEqual(validateState(machine), []);
        ran[m.id]++;
        gains.xp += machine.farm.xp - s.farm.xp;
        gains.combo += (machine.farm.stats.comboActions ?? 0) - (s.farm.stats.comboActions ?? 0);
        gains.coins += machine.farm.stats['coins.earned'] - (s.farm.stats['coins.earned'] ?? 0);
        gains.goods += res.tx.events.filter((e) => e.qty > 0).length;
        gains.levelUps += res.tx.events.filter((e) => e.e === 'levelUp').length;
        gains.auto += res.tx.events.filter((e) => e.e === 'sold' && e.auto).length;
        flakes += machine.farm.event.n - s.farm.event.n;
        assert.ok(view.n > 0 && view.n <= machineReach(s, m.id));
      }
    }
  }
  for (const [id, n] of Object.entries(ran)) assert.ok(n >= (december ? 4 : 8), `${id} ran only ${n} times`);
  for (const [k, n] of Object.entries(gains)) assert.ok(n > 0 || (december && k === 'levelUps'), `no ${k} in any run: the comparison is empty`);
  return flakes;
}

// ---- buying --------------------------------------------------------------------------------------------------------------

test('the shed: 12 tiers, 9.94 million coins, bought in order, at their level, once; who bought it is on it', () => {
  assert.equal(MACHINES.flatMap((m) => m.tiers).reduce((n, t) => n + t.coins, 0), 9_938_000);
  assert.deepEqual(MACHINES.map((m) => [m.id, m.tiers.map((t) => t.lvl)]), [['tractor', [10, 18, 26]],
    ['feedcart', [12, 20, 27]], ['foreman', [14, 21, 28]], ['shaker', [16, 22, 29]]]);
  const s = farmAt(9, { coins: 20_000_000 });
  assert.deepEqual(shedView(s, ctxOf(s)).map((v) => [v.id, v.tier, v.next.code]), MACHINES.map((m) => [m.id, 0, ERR.LOCKED]));
  assert.equal(run(s, 'buyMachine', { id: 'tractor', ...BIG }).code, ERR.LOCKED);
  s.farm.xp = xpForLevel(10);
  const coins = s.farm.wallet.coins;
  const r = must(s, 'buyMachine', { id: 'tractor', ...BIG }, { pid: 'p2' });
  assert.equal(s.farm.wallet.coins, coins - 25_000);
  assert.deepEqual(evs(r, 'machineBought'), [{ e: 'machineBought', id: 'tractor', tier: 1, by: 'p2', coins: 25_000 }]);
  assert.deepEqual(s.farm.machines.tractor, { tier: 1, by: 'p2', at: T0 });
  assert.equal(run(s, 'buyMachine', { id: 'tractor', ...BIG }).code, ERR.LOCKED, 'tier 2 waits for level 18');
  assert.equal(run(s, 'buyMachine', { id: 'plough' }).code, ERR.BAD_ARGS);
  s.farm.xp = xpForLevel(29);
  assert.equal(run(s, 'buyMachine', { id: 'tractor' }).ok, true, 'less than a quarter of the purse: no question');
  s.farm.wallet.coins = 2_000_000;
  assert.equal(run(s, 'buyMachine', { id: 'tractor' }).code, ERR.BIG_SPEND);
  must(s, 'buyMachine', { id: 'tractor', ...BIG }, { now: T0 + 5 });
  assert.deepEqual(s.farm.machines.tractor, { tier: 3, by: 'p1', at: T0 + 5 });
  assert.equal(run(s, 'buyMachine', { id: 'tractor', ...BIG }).code, ERR.CAP);
  assert.equal(machineView(s, 'tractor', ctxOf(s)).next, null);
  assert.equal(run(s, 'buyMachine', { id: 'shaker', ...BIG }).ok, true);
  assert.equal(run(s, 'buyMachine', { id: 'shaker', ...BIG }).code, ERR.NO_COINS);
  assert.deepEqual(validateState(s), []);
});

test('refusals: a machine nobody bought, another machine\'s arguments, nothing to do, and why', () => {
  const s = farmAt(29);
  for (const m of MACHINES) {
    assert.equal(run(s, 'runMachine', { id: m.id }).code, ERR.LOCKED, m.id);
    assert.equal(machineView(s, m.id, ctxOf(s)).run, null);
  }
  assert.equal(run(s, 'refill', {}).code, ERR.LOCKED);
  assert.equal(run(s, 'rememberLayout', {}).code, ERR.LOCKED);
  for (const m of MACHINES) own(s, m.id, 1);
  assert.equal(run(s, 'runMachine', { id: 'shaker', crop: 'wheat' }).code, ERR.BAD_ARGS);
  assert.equal(run(s, 'runMachine', { id: 'tractor', buy: true }).code, ERR.BAD_ARGS);
  assert.equal(run(s, 'runMachine', { id: 'tractor', crop: 'gold' }).code, ERR.BAD_ARGS);
  assert.equal(run(s, 'runMachine', { id: 'tractor', crop: 'layout' }).code, ERR.LOCKED, 'layouts from tier 2');
  assert.equal(run(s, 'rememberLayout', {}).code, ERR.LOCKED);
  assert.equal(run(s, 'runMachine', { id: 'tractor' }).code, ERR.EMPTY, 'empty plots that never grew anything');
  assert.equal(run(s, 'runMachine', { id: 'feedcart' }).code, ERR.NOT_FOUND, 'no animals');
  assert.equal(run(s, 'runMachine', { id: 'shaker' }).code, ERR.NOT_FOUND, 'no trees');
  const plots = idsOf(s, 'plot');
  must(s, 'plant', { ids: plots, crop: 'corn' });
  assert.equal(run(s, 'runMachine', { id: 'tractor' }).code, ERR.NOT_READY);
  for (const m of MACHINES) {
    const v = machineView(s, m.id, ctxOf(s)).run;
    assert.equal(v.code, run(s, 'runMachine', { id: m.id }).code, `${m.id}: the grey button knows why`);
  }
});

// ---- the Tractor ------------------------------------------------------------------------------------------------------------

/** `n` plots of the farm with a ripe or growing crop, straight into the state. */
function fieldOf(s, n, crop = () => 'wheat', at = (k) => T0 - 1000 - k) {
  allLand(s);
  const made = [];
  for (let k = 0; k < n; k++) {
    const id = `f.${String(k).padStart(3, '0')}`;
    s.farm.objects[id] = { def: 'plot', x: 0, z: 0, rot: 0, placedAt: T0 - HOUR, by: 'p1', cycle: 3,
      crop: { def: crop(k), plantedAt: T0 - HOUR, readyAt: at(k), by: 'p1', cycle: 3, cut: 0, paid: 1 } };
    made.push(id);
  }
  for (const id of idsOf(s, 'plot')) if (!made.includes(id)) delete s.farm.objects[id];
  return made;
}

test('the Tractor: ripe the longest first, up to its reach, replanted with the same, seeds at their price', () => {
  const s = farmAt(29);
  fieldOf(s, 60, (k) => (k % 2 ? 'corn' : 'wheat'));                       // f.059 is ripe the longest
  own(s, 'tractor', 1);
  const v = machineView(s, 'tractor', ctxOf(s)).run;
  assert.equal(v.n, 24);
  assert.deepEqual(v.ids.slice(0, 3), ['f.059', 'f.058', 'f.057']);
  assert.deepEqual(v.plant.map((r) => [r.crop, r.plots]), [['corn', 12], ['wheat', 12]]);
  const coins = s.farm.wallet.coins;
  const r = must(s, 'runMachine', { id: 'tractor' });
  assert.deepEqual(evs(r, 'machineRun'), [{ e: 'machineRun', id: 'tractor', by: 'p1', n: 24, harvested: 24, planted: 24 }]);
  assert.equal(evs(r, 'harvested').reduce((n, e) => n + e.qty, 0), v.harvest.reduce((n, x) => n + x.units, 0));
  const spent = [];
  for (const row of Object.values(s.farm.ledger.rows)) if (row.reason === 'seed') spent.push(-row.n);
  assert.equal(spent.reduce((a, b) => a + b, 0), v.coins);
  assert.ok(s.farm.wallet.coins >= coins - v.coins);
  assert.equal(obj(s, 'f.059').crop.def, 'corn');
  assert.equal(obj(s, 'f.000').crop.readyAt, T0 - 1000, 'beyond the reach');
  // tier 3: the whole field, more than one stroke's 100
  const big = farmAt(29);
  fieldOf(big, 130);
  own(big, 'tractor', 3);
  const all = must(big, 'runMachine', { id: 'tractor' });
  assert.deepEqual([evs(all, 'harvested').length, evs(all, 'planted').length], [130, 130]);
});

test('a level-up the Tractor reaches finishes what that pull has planted, as a swipe over the field does (QA v2 r1 O-5)', () => {
  const s = farmAt(27);
  const plots = idsOf(s, 'plot').slice(0, 20);
  must(s, 'plant', { ids: plots, crop: 'raspberry', ...BIG });
  for (const id of plots) s.farm.objects[id].crop.readyAt = T0 + HOUR;
  own(s, 'tractor');
  s.farm.xp = xpForLevel(28) - 5;
  const swiped = structuredClone(plain(s));
  const o = { now: T0 + 2 * HOUR };
  assert.ok(evs(must(s, 'runMachine', { id: 'tractor' }, o), 'levelUp').length > 0);
  must(swiped, 'sweep', { ids: plots, crop: 'same' }, o);
  for (const f of [s, swiped]) assert.ok(plots.every((id) => f.farm.objects[id].crop.readyAt <= o.now), 'ripe for the next run');
});

test('the Tractor plants empty plots too: what grew there last, or the crop it is told', () => {
  const s = farmAt(29);
  const ids = fieldOf(s, 4);
  must(s, 'harvest', { ids });
  assert.ok(ids.every((id) => obj(s, id).last === 'wheat' && obj(s, id).crop === null));
  own(s, 'tractor', 1);
  must(s, 'runMachine', { id: 'tractor' });
  assert.ok(ids.every((id) => obj(s, id).crop.def === 'wheat'));
  must(s, 'uproot', { ids: ids.slice(0, 2) });
  must(s, 'runMachine', { id: 'tractor', crop: 'corn' });
  assert.deepEqual(ids.map((id) => obj(s, id).crop.def), ['corn', 'corn', 'wheat', 'wheat']);
});

test('the Tractor without coins: it still harvests, and says the seeds were short', () => {
  const s = farmAt(29, { coins: 0 });
  fieldOf(s, 6, () => 'pumpkin');
  own(s, 'tractor', 3);
  s.farm.wallet.coins = cropOf('pumpkin').seed * 2 + 1;
  const r = must(s, 'runMachine', { id: 'tractor' });
  const e = evs(r, 'machineRun')[0];
  assert.equal(e.harvested, 6);
  assert.ok(e.planted >= 2 && e.planted < 6 ? e.short === true : e.planted === 6);
  // an empty field and no coins: refused with the reason
  const t = farmAt(29);
  const ids = fieldOf(t, 3, () => 'pumpkin');
  must(t, 'harvest', { ids });
  t.farm.wallet.coins = 0;
  t.farm.seeds = {};
  own(t, 'tractor', 3);
  assert.equal(run(t, 'runMachine', { id: 'tractor' }).code, ERR.NO_COINS);
});

test('the remembered layout: every plot gets back what it carried, whatever grew there meanwhile', () => {
  const s = farmAt(29);
  s.farm.wallet.coins = 9_000_000;
  const crops = ['wheat', 'corn', 'carrot', 'pumpkin'];
  const ids = fieldOf(s, 12, (k) => crops[k % 4]);
  own(s, 'tractor', 2);
  assert.equal(run(s, 'runMachine', { id: 'tractor', crop: 'layout' }).code, ERR.EMPTY, 'nothing remembered yet');
  const r = must(s, 'rememberLayout', {});
  assert.deepEqual(evs(r, 'layoutRemembered'), [{ e: 'layoutRemembered', n: 12, by: 'p1' }]);
  assert.equal(run(s, 'rememberLayout', {}).code, ERR.ALREADY_DONE);
  must(s, 'runMachine', { id: 'tractor', crop: 'wheat' });
  assert.ok(ids.every((id) => obj(s, id).crop.def === 'wheat'));
  assert.equal(machineView(s, 'tractor', ctxOf(s)).layout.stale, true);
  must(s, 'runMachine', { id: 'tractor', crop: 'layout' }, { now: T0 + 3 * HOUR });
  assert.deepEqual(ids.map((id) => obj(s, id).crop.def), ids.map((_, k) => crops[k % 4]));
  must(s, 'buyMachine', { id: 'tractor', ...BIG }, { now: T0 + 3 * HOUR });
  assert.equal(Object.keys(s.farm.machines.tractor.layout).length, 12, 'the next tier keeps it');
  assert.deepEqual(validateState(s).filter((e) => !/overlaps|outside/.test(e)), []);
});

test('memories of content that has gone (a mod taken off) are skipped, and never stop the farm', () => {
  const { s } = workshops(29);
  const bakery = idsOf(s, 'bakery')[0];
  const [a, b] = idsOf(s, 'plot');
  obj(s, a).last = 'x_moon_melon';
  obj(s, b).last = 'wheat';
  obj(s, bakery).last = 'x_moon_pie';
  own(s, 'tractor', 3);
  own(s, 'foreman', 3);
  s.farm.machines.tractor.layout = { [a]: 'x_moon_melon', [b]: 'corn', 'gone.1.0': 'wheat' };
  assert.deepEqual(validateState(s), []);
  assert.equal(machineView(s, 'foreman', ctxOf(s)).run.rows.find((r) => r.id === bakery).why, 'none');
  must(s, 'runMachine', { id: 'tractor' });
  assert.deepEqual([obj(s, a).crop, obj(s, b).crop.def], [null, 'wheat']);
  must(s, 'uproot', { ids: [b] });
  must(s, 'runMachine', { id: 'tractor', crop: 'layout' });
  assert.deepEqual([obj(s, a).crop, obj(s, b).crop.def], [null, 'corn']);
});

test('a Giant is never touched by the Tractor, in the field or in the empty plots', () => {
  const s = startFarm(4, { level: 29, m1b: true });
  own(s, 'tractor', 3);
  const now = T0 + 12 * HOUR;
  const giants = Object.keys(s.farm.objects).filter((id) => s.farm.objects[id].crop?.giant);
  assert.ok(giants.length === 9);
  const r = run(s, 'runMachine', { id: 'tractor', crop: 'wheat' }, { now });
  assert.ok(r.ok);
  assert.ok(giants.every((id) => s.farm.objects[id].crop.giant === giants[0]));
});

// ---- feeding everybody ----------------------------------------------------------------------------------------------------

function barnyard(n = { chicken: 6, cow: 3 }) {
  const s = farmAt(29, { coins: 9_000_000 });
  allLand(s);
  for (const [def, k] of Object.entries(n)) {
    for (let i = 0; i < k; i++) {
      const home = { chicken: 'coop', cow: 'cow_barn', sheep: 'pasture' }[def];
      if (!idsOf(s, home).length) placeDef(s, home, BIG);
      must(s, 'buyAnimal', { def, adult: true, ...BIG });
    }
  }
  return s;
}

test('feed all: the price on the button is the price paid; Barn feed first, feed that is kept stays, the Barn full or not', () => {
  const s = barnyard();
  give(s, 'chicken_feed', 4);
  give(s, 'livestock_feed', 5);
  must(s, 'keep', { item: 'livestock_feed', n: 5 });
  s.farm.inventory.wheat = barnCap(s);
  s.farm.overflow.wheat = barnCap(s);
  const p = feedEverybody(s, ctxOf(s));
  const cowQty = CONTENT.animals.get('cow').feedQty;
  assert.deepEqual([p.feed, p.collect, p.code], [9, 0, null]);
  assert.deepEqual(p.buy, { chicken_feed: 2, livestock_feed: 3 * cowQty });
  assert.equal(p.coins, 2 * itemOf('chicken_feed').storePrice + 3 * cowQty * itemOf('livestock_feed').storePrice);
  const coins = s.farm.wallet.coins;
  const r = must(s, 'tend', { ids: p.homes, buy: true });
  assert.equal(evs(r, 'fed').length, 9);
  assert.equal(s.farm.wallet.coins, coins - p.coins);
  assert.equal(s.farm.stats['coins.spent'] > 0, true);
  assert.equal(available(s, 'chicken_feed'), 0);
  assert.equal(available(s, 'livestock_feed'), 5, 'kept feed is not touched, and nothing asked');
  assert.deepEqual(validateState(s), []);
  assert.equal(feedEverybody(s, ctxOf(s)).code, ERR.NOT_READY, 'everybody eats already');
});

test('tend without buy is what it was: no feed, no meal; collect takes no `buy`', () => {
  const s = barnyard({ chicken: 2 });
  const [coop] = idsOf(s, 'coop');
  assert.equal(run(s, 'tend', { id: coop }).code, ERR.NO_ITEMS);
  assert.equal(run(s, 'tend', { id: coop, buy: false }).code, ERR.NO_ITEMS);
  assert.equal(run(s, 'collect', { id: coop, buy: true }).code, ERR.BAD_ARGS);
  must(s, 'feed', { id: coop, buy: true });
});

test('feed all with few coins feeds those it can pay for; a price above a quarter of the purse asks once', () => {
  const s = barnyard({ chicken: 6 });
  const price = itemOf('chicken_feed').storePrice;
  s.farm.wallet.coins = price * 2 + 1;
  const r = must(s, 'tend', { ids: idsOf(s, 'coop'), buy: true });
  assert.equal(evs(r, 'fed').length, 2);
  assert.equal(feedEverybody(s, ctxOf(s)).code, ERR.NO_COINS, 'the button says why, though two eat already');
  // BIG_SPEND: many animals of an expensive feed, on a small purse
  const t = barnyard({ cow: 8, chicken: 6 });
  const q = feedEverybody(t, ctxOf(t));
  for (const o of Object.values(t.farm.objects)) if (o.home) o.fedAt = null;
  t.farm.wallet.coins = 1300;
  const big = { ...CONTENT.animals.get('cow') };
  assert.ok(big && q.coins > 0);
  assert.equal(feedEverybody(t, ctxOf(t)).big, feedEverybody(t, ctxOf(t)).coins > 1000);
});

test('the Feed Cart: whole homes, the hungry ones first, its reach, and `buy` like by hand', () => {
  const s = barnyard({ chicken: 3, cow: 2, sheep: 2 });
  own(s, 'feedcart', 1);
  assert.equal(run(s, 'runMachine', { id: 'feedcart' }).code, ERR.NO_ITEMS, 'no feed in the Barn');
  assert.ok(Object.keys(machineView(s, 'feedcart', ctxOf(s)).run.short).length > 0, 'and which feed is missing');
  const v = machineView(s, 'feedcart', ctxOf(s), { buy: true }).run;
  assert.equal(v.n, 3);
  const coins = s.farm.wallet.coins;
  const r = must(s, 'runMachine', { id: 'feedcart', buy: true, ...BIG });
  assert.equal(evs(r, 'machineRun')[0].fed, 7);
  assert.equal(s.farm.wallet.coins, coins - v.coins);
});

// ---- the Foreman ----------------------------------------------------------------------------------------------------------

function workshops(level = 29) {
  const s = farmAt(level, { coins: 90_000_000 });
  allLand(s);
  s.farm.expansions = [...CONTENT.expansions.keys()];
  const shops = [];
  for (const b of CONTENT.buildings.values()) {
    if (b.kind !== 'building' || b.retired || b.shop === false || b.unlock > level) continue;
    try { shops.push(placeDef(s, b.id, BIG)); } catch { /* no spot, or not sold here */ }
  }
  return { s, shops };
}

test('the Foreman, tier 3: every workshop of the farm emptied and refilled with one tap', () => {
  const { s, shops } = workshops();
  assert.ok(shops.length >= 12, `${shops.length} workshops`);
  s.farm.barn = CONTENT.barn.length;
  let n = 0;
  for (const id of shops) {
    const o = obj(s, id);
    const r = [...CONTENT.recipes.values(), ...CONTENT.feeds.values()].find((x) => x.building === o.def && !x.retired && !x.duet && x.unlock <= 29);
    if (!r) continue;
    if (r.inputs) for (const [k, q] of Object.entries(r.inputs)) give(s, k, q * 12 + 20);
    else { give(s, 'wheat', 40); give(s, 'carrot', 40); give(s, 'tomato', 40); }
    must(s, 'craft', { id, recipe: r.id });
    n++;
  }
  own(s, 'foreman', 3);
  const now = T0 + 48 * HOUR;
  const v = machineView(s, 'foreman', ctxOf(s, now)).run;
  assert.equal(v.n, n);
  const r = must(s, 'runMachine', { id: 'foreman' }, { now });
  assert.equal(new Set(evs(r, 'crafted').map((e) => e.id)).size, n, 'every tray emptied');
  assert.equal(new Set(evs(r, 'queued').map((e) => e.id)).size, n, 'every workshop works again');
  for (const row of v.rows.slice(0, v.n)) {
    assert.equal(obj(s, row.id).queue.length, row.queue, `${row.def}: the preview counted right`);
    assert.ok(obj(s, row.id).queue.every((q) => q.r === row.recipe));
  }
  assert.deepEqual(validateState(s), []);
});

test('"Same again" on one workshop is tier 1; more at once needs the reach', () => {
  const { s, shops } = workshops(20);
  const bakery = idsOf(s, 'bakery')[0];
  const mill = idsOf(s, 'sawmill')[0];
  give(s, 'wheat', 40);
  give(s, 'flour', 30);
  give(s, 'egg', 30);
  give(s, 'wood', 60);
  must(s, 'craft', { id: bakery, recipe: 'bread' });
  must(s, 'craft', { id: mill, recipe: 'planks' });
  const now = T0 + 6 * HOUR;
  assert.equal(refillView(s, bakery, ctxOf(s, now)).code, ERR.LOCKED);
  assert.equal(run(s, 'refill', { ids: [bakery] }, { now }).code, ERR.LOCKED);
  own(s, 'foreman', 1);
  assert.equal(run(s, 'refill', { ids: [bakery, mill] }, { now }).code, ERR.LOCKED);
  assert.equal(run(s, 'refill', { ids: ['home.0.0'] }, { now }).code, ERR.NOT_FOUND);
  const v = refillView(s, bakery, ctxOf(s, now));
  assert.deepEqual([v.code, v.tray, v.recipe, v.queue], [null, 1, 'bread', obj(s, bakery).slots]);
  must(s, 'refill', { ids: [bakery] }, { now });
  assert.equal(obj(s, bakery).queue.length, obj(s, bakery).slots);
  assert.equal(obj(s, mill).queue.length, 1, 'the other one waits');
  assert.equal(run(s, 'refill', { ids: [bakery] }, { now }).code, ERR.QUEUE_FULL);
  assert.equal(shops.length > 2, true);
});

test('the Foreman spares what is kept or reserved and skips what cannot be made', () => {
  const { s } = workshops(20);
  s.farm.orders.slots = {};
  s.farm.folk.posts = {};
  const bakery = idsOf(s, 'bakery')[0];
  give(s, 'flour', 40);
  give(s, 'egg', 40);
  give(s, 'wheat', 40);
  must(s, 'craft', { id: bakery, recipe: 'bread' });
  own(s, 'foreman', 1);
  const inputs = CONTENT.recipes.get('bread').inputs;
  const [item] = Object.keys(inputs);
  const now = T0 + 6 * HOUR;
  must(s, 'keep', { item, n: available(s, item) - inputs[item] });           // one bread's worth is free
  assert.equal(refillView(s, bakery, ctxOf(s, now)).queue, 1);
  assert.equal(refillView(s, bakery, ctxOf(s, now)).why, 'goods');
  s.farm.orders.slots = { 0: { order: { items: { [item]: available(s, item) } }, pin: 'p2' } };
  assert.equal(reservedOf(s, item), available(s, item));
  const r = must(s, 'refill', { ids: [bakery] }, { now });
  assert.equal(evs(r, 'crafted').length, 1, 'the tray is emptied all the same');
  assert.equal(evs(r, 'queued').length, 0);
  assert.equal(run(s, 'refill', { ids: [bakery] }, { now }).code, ERR.NO_ITEMS);
});

test('"Same again" of a duet recipe is what `craft` alone makes of it: slow-cooked, the same farm to the last field', () => {
  const { s } = workshops(29);
  const r = [...CONTENT.recipes.values()].find((x) => x.duet && !x.retired && x.unlock <= 29 && idsOf(s, x.building).length);
  assert.ok(r, 'a duet recipe on this farm');
  const id = idsOf(s, r.building)[0];
  for (const [k, q] of Object.entries(r.inputs)) give(s, k, q * 6);
  must(s, 'duet', { id, recipe: r.id });                                       // both cooked it together once
  must(s, 'duet', { id, recipe: r.id }, { pid: 'p2', now: T0 + 1000 });
  assert.deepEqual([obj(s, id).queue.length, obj(s, id).queue[0].duet, obj(s, id).last], [1, true, r.id]);
  own(s, 'foreman', 1);
  const free = obj(s, id).slots - 1;
  const hand = structuredClone(plain(s));
  const now = T0 + MIN;
  must(s, 'refill', { ids: [id] }, { now });
  for (let i = 0; i < free; i++) must(hand, 'craft', { id, recipe: r.id }, { now });
  assert.ok(obj(s, id).queue.slice(1).every((q) => q.slow === true && q.pair === undefined));
  assert.deepEqual(plain(s), plain(hand));
});

test('an old farm\'s workshops know what they make: the queue, else what the farm made most, else the feed eaten most', () => {
  const s = barnyard({ chicken: 2, cow: 3 });
  const mill = placeDef(s, 'feed_mill', BIG);
  const bakery = placeDef(s, 'bakery', BIG);
  assert.equal(obj(s, bakery).last, undefined);
  assert.equal(lastMade(s, obj(s, bakery)), null);
  assert.equal(lastMade(s, obj(s, mill)), 'livestock_feed');
  s.farm.mastery.bread = 4;
  s.farm.mastery.cookies = 9;
  assert.equal(lastMade(s, obj(s, bakery)), 'cookies');
  obj(s, bakery).queue = [{ r: 'bread', s: T0, e: T0 + 1, by: 'p1', in: {} }];
  assert.equal(lastMade(s, obj(s, bakery)), 'bread');
});

// ---- the Tree Shaker, Fertilizer on everything ------------------------------------------------------------------------------

test('the Tree Shaker: ripe fruit trees only, ripe the longest first, five at tier 1; the Pine is for the Axe', () => {
  const s = farmAt(29, { coins: 9_000_000 });
  allLand(s);
  const trees = [];
  for (const def of ['apple_tree', 'cherry_tree']) for (let i = 0; i < 6; i++) trees.push(placeDef(s, def, BIG));
  trees.length = 7;
  for (const id of idsOf(s, 'cherry_tree').concat(idsOf(s, 'apple_tree'))) if (!trees.includes(id)) delete s.farm.objects[id];
  const pine = placeDef(s, 'pine', BIG);
  trees.concat(pine).forEach((id, k) => Object.assign(s.farm.objects[id], { matureAt: T0 - HOUR, startedAt: T0 - HOUR, readyAt: T0 - 1 - k }));
  own(s, 'shaker', 1);
  const v = machineView(s, 'shaker', ctxOf(s)).run;
  assert.deepEqual(v.ids, trees.slice(2).reverse());
  const r = must(s, 'runMachine', { id: 'shaker' });
  assert.equal(evs(r, 'picked').length, 5);
  assert.equal(evs(r, 'picked').reduce((n, e) => n + e.qty, 0), v.fruit.reduce((n, x) => n + x.units, 0));
  must(s, 'runMachine', { id: 'shaker' });
  assert.equal(run(s, 'runMachine', { id: 'shaker' }).code, ERR.NOT_READY);
  assert.equal(obj(s, pine).cycle, 0);
});

test('Fertilizer on everything: every growing crop that can take it, the slowest first when there is not enough', () => {
  const s = farmAt(29);
  const ids = fieldOf(s, 8, (k) => (k < 4 ? 'corn' : k < 7 ? 'pumpkin' : 'wheat'), () => T0 + 1);
  for (const id of ids) {
    const c = s.farm.objects[id].crop;
    c.plantedAt = T0;
    c.readyAt = T0 + cropOf(c.def).growMs;
  }
  assert.equal(run(s, 'spreadFertilizer', {}).code, ERR.NO_ITEMS);
  give(s, FERTILIZER.item, 5);
  const v = spreadView(s, ctxOf(s));
  assert.equal(v.want, ids.filter((id) => cropOf(s.farm.objects[id].crop.def).growMs >= 30 * MIN).length);
  assert.equal(v.ids.length, Math.min(5, v.want));
  assert.ok(v.ids.slice(0, 3).every((id) => s.farm.objects[id].crop.def === 'pumpkin'), 'the slowest first');
  const r = must(s, 'spreadFertilizer', {});
  assert.deepEqual(evs(r, 'fertilized').map((e) => e.id), v.ids);
  assert.deepEqual(evs(r, 'fertilizedAll'), [{ e: 'fertilizedAll', n: v.ids.length, by: 'p1' }]);
  assert.equal(available(s, FERTILIZER.item), 5 - v.ids.length);
  give(s, FERTILIZER.item, 50);
  if (v.want > v.ids.length) must(s, 'spreadFertilizer', {});
  assert.equal(run(s, 'spreadFertilizer', {}).code, ERR.NOT_NEEDED);
  assert.equal(run(farmAt(5), 'spreadFertilizer', {}).code, ERR.LOCKED);
  assert.ok(stockOf(s) >= 0 && defOf('plot') && machineOf('tractor'));
});
