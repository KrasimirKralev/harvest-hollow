// `sweep` (v2): one pull over the field harvests what is ripe and plants it again. The heart of it is an equality: a
// sweep leaves the farm exactly as `harvest` and then `plant` leave the same farm, whatever the mix of plots, purse,
// packets and Barn. Then the cases of its own: out of coins, a full Barn, plot.last, and the fuzz and two-client runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACTIONS } from '../shared/rules/index.js';
import { validateState } from '../shared/rules/state.js';
import { seedPrice, planSweep } from '../shared/rules/actions/farming.js';
import { liveAt, cropOf } from '../shared/content/index.js';
import { ERR } from '../shared/net/protocol.js';
import { farmAt, run, must, idsOf, evs, give, ledgerBalanced, T0, HOUR } from './helpers/rules.js';
import { fuzz, converge, startFarm, enableSweep, SWEEP_FUZZED } from './helpers/econ-fuzz.js';
import { mergeArgs } from '../public/js/net/sync.js';

const clone = (s) => JSON.parse(JSON.stringify(s));
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Farms whose level cannot move in one stroke: the credit of a sweep is settled at its end, like any action's. */
const LEVEL = 12;
function field(rnd, { coins }) {
  const s = farmAt(LEVEL, { coins: 1_000_000 });
  const plots = idsOf(s, 'plot');
  const crops = liveAt('crops', LEVEL).map((c) => c.id);
  const pick = (l) => l[Math.floor(rnd() * l.length)];
  for (const id of plots) {
    const o = s.farm.objects[id];
    const kind = rnd();
    if (rnd() < 0.3) o.compost = true;
    if (rnd() < 0.5) o.last = pick(crops);
    if (kind < 0.25) continue;                              // empty
    const def = pick(crops);
    const ripe = kind < 0.8;
    o.crop = { def, plantedAt: T0 - 50 * HOUR, readyAt: ripe ? T0 - (rnd() < 0.5 ? 1 : 49 * HOUR) : T0 + HOUR, by: pick(['p1', 'p2']), cycle: o.cycle, cut: 0 };
    if (rnd() < 0.1) o.crop.golden = true;
  }
  s.farm.xpFrac = Math.floor(rnd() * 100);
  s.farm.wallet.coins = coins;
  if (rnd() < 0.5) s.farm.seeds[pick(crops)] = 1 + Math.floor(rnd() * 5);
  return { s, plots, crops, pick };
}
/** The farm without what a second action adds by itself (the ledger's rows are per action). */
function plainFarm(s) {
  const c = clone(s);
  delete c.meta.version;
  delete c.farm.ledger;
  delete c.farm.feed;
  return c;
}

test('sweep with a crop == harvest, then plant, on the same state (random fields)', () => {
  let both = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const rnd = rng(seed);
    const { s, plots, crops, pick } = field(rnd, { coins: rnd() < 0.4 ? Math.floor(rnd() * 400) : 1_000_000 });
    if (rnd() < 0.15) give(s, 'wheat', 100 + Math.floor(rnd() * 200));        // near the point where the Barn says no
    const ids = plots.filter(() => rnd() < 0.8);
    if (!ids.length) continue;
    const crop = pick(crops);
    const a = clone(s);
    const b = clone(s);
    const h = run(a, 'harvest', { ids });
    const p = run(a, 'plant', { ids, crop });
    const w = run(b, 'sweep', { ids, crop });
    assert.equal(w.ok, h.ok || p.ok, `seed ${seed}: ${w.code} / ${h.code} ${p.code}`);
    if (!w.ok) continue;
    if (h.ok && p.ok) both++;
    assert.deepEqual(plainFarm(b), plainFarm(a), `seed ${seed}`);
    const deeds = (r) => (r.ok ? r.tx.events : []).filter((e) => ['harvested', 'planted', 'giantFormed'].includes(e.e));
    assert.deepEqual(deeds(w), [...deeds(h), ...deeds(p)], `seed ${seed}: the same events per plot`);
    assert.deepEqual(validateState(b), [], `seed ${seed}`);
  }
  assert.ok(both > 60, `${both} fields had both halves`);
});

test('sweep "same" == harvest, then plant each plot\'s own crop again (random fields, coins for all)', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const rnd = rng(9000 + seed);
    const { s, plots } = field(rnd, { coins: 1_000_000 });
    const ids = plots.filter(() => rnd() < 0.8);
    if (!ids.length) continue;
    const a = clone(s);
    const b = clone(s);
    const want = new Map();
    for (const id of ids) {
      const o = s.farm.objects[id];
      const def = !o.crop ? o.last : o.crop.readyAt <= T0 ? o.crop.def : undefined;
      if (def) want.set(def, [...(want.get(def) ?? []), id]);
    }
    run(a, 'harvest', { ids });
    for (const [crop, list] of want) must(a, 'plant', { ids: list, crop });
    const w = run(b, 'sweep', { ids, crop: 'same' });
    assert.equal(w.ok, want.size > 0, `seed ${seed}`);
    if (!w.ok) continue;
    const [x, y] = [plainFarm(b), plainFarm(a)];
    assert.deepEqual(x.farm.objects, y.farm.objects, `seed ${seed}`);
    assert.deepEqual([x.farm.wallet, x.farm.inventory, x.farm.overflow, x.farm.seeds, x.farm.xp, x.farm.xpFrac],
      [y.farm.wallet, y.farm.inventory, y.farm.overflow, y.farm.seeds, y.farm.xp, y.farm.xpFrac], `seed ${seed}`);
  }
});

/** A row of ripe wheat on the first `n` plots, the rest empty. */
function ripe(n, { coins = 1_000_000, level = LEVEL, crop = 'wheat' } = {}) {
  const s = farmAt(level, { coins });
  const plots = idsOf(s, 'plot');
  for (const id of plots.slice(0, n)) {
    const o = s.farm.objects[id];
    o.crop = { def: crop, plantedAt: T0 - 5 * HOUR, readyAt: T0 - 1, by: 'p1', cycle: o.cycle, cut: 0 };
  }
  return { s, plots };
}

test('out of coins: it goes on harvesting, stops planting, and the receipt says short', () => {
  const { s, plots } = ripe(6);
  const seed = seedPrice(s, cropOf('wheat'), 'p1');
  s.farm.wallet.coins = seed * 2 + (seed > 1 ? 1 : 0);
  const start = s.farm.wallet.coins;
  const r = must(s, 'sweep', { ids: plots.slice(0, 6), crop: 'same' });
  assert.deepEqual(evs(r, 'swept').map(({ harvested, planted, short }) => ({ harvested, planted, short })),
    [{ harvested: 6, planted: 2, short: true }]);
  assert.deepEqual(plots.slice(0, 6).map((id) => s.farm.objects[id].crop?.def ?? null), ['wheat', 'wheat', null, null, null, null]);
  assert.ok(ledgerBalanced(s, start));
  // the empty ones remember: with coins again, the same pull plants them
  s.farm.wallet.coins = 1000;
  const again = must(s, 'sweep', { ids: plots.slice(0, 6), crop: 'same' });
  assert.deepEqual(evs(again, 'swept').map(({ harvested, planted, short }) => ({ harvested, planted, short })), [{ harvested: 0, planted: 4, short: undefined }]);
  // and nothing to do says why
  s.farm.wallet.coins = 0;
  assert.equal(run(s, 'sweep', { ids: plots.slice(0, 6), crop: 'same' }).code, ERR.NOT_READY);
});

test('a full Barn: the crop waits, ripe, and nothing is planted over it; the receipt counts them', () => {
  const { s, plots } = ripe(4);
  give(s, 'corn', 5000);
  assert.equal(run(s, 'sweep', { ids: plots.slice(0, 4), crop: 'same' }).code, ERR.STORAGE_FULL);
  s.farm.objects[plots[5]].last = 'wheat';
  const r = must(s, 'sweep', { ids: [...plots.slice(0, 4), plots[5]], crop: 'same' });
  assert.deepEqual(evs(r, 'swept'), [{ e: 'swept', by: 'p1', harvested: 0, planted: 1, full: 4 }]);
  assert.deepEqual(plots.slice(0, 4).map((id) => s.farm.objects[id].crop.plantedAt), Array(4).fill(T0 - 5 * HOUR));
});

test('"same" on an empty plot: its last crop, else it is passed over; a crop the farm may not plant is only harvested', () => {
  const { s, plots } = ripe(1);
  const r = must(s, 'sweep', { ids: [plots[0], plots[1]], crop: 'same' });
  assert.deepEqual(evs(r, 'planted').map((e) => e.id), [plots[0]]);
  assert.equal(s.farm.objects[plots[0]].last, 'wheat');
  assert.equal(run(s, 'sweep', { ids: [plots[1]], crop: 'same' }).code, ERR.EMPTY);
  assert.equal(run(s, 'sweep', { ids: [plots[0]], crop: 'same' }).code, ERR.NOT_READY);
  s.farm.objects[plots[1]].last = 'gone_with_its_mod';
  assert.deepEqual(validateState(s), []);
  assert.equal(run(s, 'sweep', { ids: [plots[1]], crop: 'same' }).code, ERR.EMPTY);
  // a crop of a later level (a save from another time): harvested, not planted
  const late = [...liveAt('crops', 40)].find((c) => c.unlock > 14);
  const { s: t, plots: q } = ripe(1, { crop: late.id });
  const x = must(t, 'sweep', { ids: [q[0]], crop: 'same' });
  assert.deepEqual(evs(x, 'swept'), [{ e: 'swept', by: 'p1', harvested: 1, planted: 0 }]);
  assert.equal(run(t, 'sweep', { ids: [q[0]], crop: late.id }).code, ERR.LOCKED);
});

test('a level-up reached by a sweep finishes everything growing, what it just planted included (owner rule)', () => {
  const { s, plots } = ripe(6, { level: 5 });
  s.farm.xp -= 1;                                            // one XP before level 5
  const r = must(s, 'sweep', { ids: plots.slice(0, 6), crop: 'same' });
  assert.equal(evs(r, 'levelUp').filter((e) => e.scope === 'farm').length, 1);
  for (const id of plots.slice(0, 6)) assert.ok(s.farm.objects[id].crop.readyAt <= T0);
  assert.deepEqual(validateState(s), []);
});

test('arguments: ids and a crop or "same"; held sweeps of one stroke merge when they plant the same', () => {
  const { s, plots } = ripe(2);
  for (const args of [{ ids: plots.slice(0, 2) }, { ids: [], crop: 'same' }, { id: plots[0], crop: 'same' }, { ids: [plots[0]], crop: 'nope' },
    { ids: [plots[0], plots[0]], crop: 'same' }, { ids: [plots[0]], crop: 'constructor' }]) assert.equal(run(s, 'sweep', args).code, ERR.BAD_ARGS);
  assert.deepEqual(mergeArgs('sweep', { ids: ['a'], crop: 'same' }, { ids: ['b', 'c'], crop: 'same' }), { ids: ['a', 'b', 'c'], crop: 'same' });
  assert.equal(mergeArgs('sweep', { ids: ['a'], crop: 'same' }, { ids: ['b'], crop: 'corn' }), null);
  assert.equal(ACTIONS.sweep.check(s, { ids: [plots[0]], crop: 'same' }, { now: T0, pid: 'p1', grace: 0, rng: () => 0.5 }), null);
});

test('the fuzz with sweeps in the mix: key order, round trips, validity, the economy invariants, two clients converge', () => {
  enableSweep();
  const start = (seed) => { const s = startFarm(seed, { level: 12 }); s.farm.wallet.coins = 200_000; return s; };
  const accepted = fuzz({ seeds: [2, 4, 8], steps: 160, start, roundTripEvery: 6 });
  assert.deepEqual(SWEEP_FUZZED.filter((t) => !accepted.has(t)), []);
  converge({ seeds: [2, 4], steps: 90, start });
  enableSweep(false);
});

const SAVE = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '.scratch', 'box-save-1223', 'farm.json');
test('a copy of the owners\' farm: the whole field in one sweep, valid before and after, forty plots replanted', { skip: !fs.existsSync(SAVE) && 'no save copy' }, async () => {
  const { default: os } = await import('node:os');
  const { Persist } = await import('../server/persist.js');
  const { loadFarm } = await import('../server/app.js');
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'v2i-sweep-'));
  try {
    fs.copyFileSync(SAVE, path.join(tmp, 'farm.json'));
    const persist = new Persist(tmp, { log: { info() {}, warn() {}, error() {}, log() {} } });
    const { state } = loadFarm(persist, { tz: 'Europe/Sofia', log: { info() {}, warn() {}, error() {}, log() {} } });
    persist.close();
    assert.deepEqual(validateState(state), []);
    const now = Date.now();
    const pid = Object.keys(state.players)[0];
    const plots = Object.keys(state.farm.objects).filter((id) => state.farm.objects[id].def === 'plot' && !state.farm.objects[id].crop?.giant).slice(0, 100);
    state.farm.wallet.coins = 1_000_000;
    state.farm.inventory = {};
    state.farm.overflow = {};
    for (const id of plots) {
      const o = state.farm.objects[id];
      o.crop = { def: 'wheat', plantedAt: now - HOUR, readyAt: now - 1000, by: pid, cycle: o.cycle, cut: 0 };
    }
    const plan = planSweep(state, { ids: plots, crop: 'same' }, { now, pid, grace: 0, rng: () => 0.5 });
    assert.equal(plan.ripe.length, plots.length);
    const r = run(state, 'sweep', { ids: plots, crop: 'same' }, { pid, now });
    assert.ok(r.ok, r.code);
    assert.equal(evs(r, 'swept')[0].planted, plots.length);
    assert.deepEqual(validateState(state), []);
    assert.ok(plots.length >= 40, `${plots.length} plots`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
