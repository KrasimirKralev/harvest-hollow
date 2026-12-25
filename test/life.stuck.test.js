// v2, life lane: what comes due a few ms after a system action ran is done in the same breath, never called stuck.
// The live farm wrote 149 `system-stuck-_crate` incidents in two months: a crate lives exactly 24 balloon passes and the
// drop is stamped a few ms late, so the old crate expired 2 to 6 ms after the new pass and runDue(), which read the clock
// again on every look, found `_crate` "still due" and put it to sleep for a minute. Any type with two moments had it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../server/engine.js';
import { Scheduler } from '../server/scheduler.js';
import { dropMomentOf, passOf } from '../shared/rules/actions/crates.js';
import { CRATES } from '../shared/content/index.js';
import { resetGrid } from '../shared/rules/grid-cache.js';
import { makeFarm, T0 } from './helpers.js';
const quiet = { log() {}, info() {}, warn() {}, error() {} };

/** The wall clock as the engine meets it: every read costs a little time (journal append, broadcast), so it moves on. */
const ticking = (t, step = 1) => ({ t, now() { const v = this.t; this.t += step; return v; }, observe() {} });

function rig(state, clock) {
  const incidents = [];
  const lines = [];
  const engine = new Engine({ state, server: { clock: {}, clients: {}, auth: {} }, clock, log: quiet, journal: { append: (l) => lines.push(l) } });
  engine.incident = (name, data) => incidents.push([name, data]);
  const sched = new Scheduler({ engine, persist: { syncTick() {}, snapshot: async () => {} }, clock, cfg: { snapshotMs: 1e9 }, log: quiet });
  return { engine, sched, incidents, lines };
}

/** An L5 farm with everything time-driven settled at `at`. */
function settled(at, edit = () => {}) {
  const state = makeFarm({ players: ['p1'] });
  state.farm.xp = 5000;
  const clock = ticking(at, 0);
  const { engine } = rig(state, clock);
  engine.runDue();
  edit(state);
  resetGrid(state);
  return state;
}

test('a crate that expires 2 ms after a balloon pass drops is collected at once, not called stuck', async () => {
  const K = passOf(T0 + 86_400_000);
  const before = dropMomentOf(K) + 1000;
  const state = settled(before, (s) => {
    for (const id of Object.keys(s.farm.objects)) if (s.farm.objects[id].def === CRATES.def) delete s.farm.objects[id];
    s.farm.crates = { k: K, n: 1 };
    // what the live server writes: the timer ran 3 ms after the drop moment, so `until` = dropMoment(k + 24) + 3
    s.farm.objects['crate.old'] = { def: CRATES.def, x: 40, z: 40, rot: 0, placedAt: dropMomentOf(K + 1) + 3 - CRATES.keepMs, by: 'sys', k: K - 23,
      until: dropMomentOf(K + 1) + 3 };
  });
  assert.equal(CRATES.keepMs % CRATES.everyMs, 0, 'a crate lives a whole number of balloon passes');
  const clock = ticking(dropMomentOf(K + 1) + 1);          // this time the timer ran 1 ms after the moment
  const { engine, sched, incidents, lines } = rig(state, clock);
  sched.fire();                                            // runDue() then arm(), as the live timer does
  await new Promise((r) => setTimeout(r, 60));            // the scheduler re-arms for what comes due a moment later
  sched.stop();
  assert.deepEqual(incidents.map(([n, d]) => [n, d.code]), [], 'no incident');
  assert.equal(state.farm.objects['crate.old'], undefined, 'the old crate went to the Barn in the same tick');
  assert.equal(engine.stuck.size, 0, 'nothing backs off for a minute');
  assert.ok(lines.filter((l) => l.type === '_crate').length >= 1);
});

test('two order slots that refill 2 ms apart are both filled at once (the board never shows an empty slot for a minute)', async () => {
  const at = T0 + 86_400_000;
  const state = settled(at, (s) => {
    const slots = s.farm.orders.slots;
    const [a, b] = Object.keys(slots);
    slots[a] = { availableAt: at + 5000, order: null, pin: null, flag: null };
    slots[b] = { availableAt: at + 5002, order: null, pin: null, flag: null };
  });
  const clock = ticking(at + 5000);
  const { sched, incidents } = rig(state, clock);
  sched.fire();
  await new Promise((r) => setTimeout(r, 60));            // the scheduler re-arms for what comes due a moment later
  sched.stop();
  assert.deepEqual(incidents.map(([n, d]) => [n, d.code]), []);
  const empty = Object.values(state.farm.orders.slots).filter((s) => s.order === null && s.availableAt <= clock.t);
  assert.equal(empty.length, 0, 'every refilled slot holds an order');
});

test('any type with two due moments a few ms apart (same mechanism for _pen, _gift, _wishRelease, _petFind, _regrow)', async () => {
  // injected list: `_seen` is due for p1 at t and for p2 at t + 2 (one TYPE, two independent moments)
  const t = T0 + 5000;
  const at = { p1: t, p2: t + 2 };
  const due = {
    dueSystemActions: (s, now) => Object.keys(at).filter((p) => now >= at[p] && s.players[p].lastSeenAt < at[p]).slice(0, 1)
      .map((pid) => ({ type: '_seen', args: { pid } })),
    nextSystemDueAt: (s) => Math.min(...Object.keys(at).map((p) => (s.players[p].lastSeenAt < at[p] ? at[p] : Infinity))),
  };
  const state = makeFarm({ players: ['p1', 'p2'] });
  const clock = ticking(t);
  const { engine, sched, incidents } = rig(state, clock);
  engine.due = due;
  sched.fire();
  await new Promise((r) => setTimeout(r, 60));
  sched.stop();
  assert.deepEqual(incidents.map(([n, d]) => [n, d.code]), []);
  assert.ok(state.players.p2.lastSeenAt >= at.p2, 'the second one ran too');
});
