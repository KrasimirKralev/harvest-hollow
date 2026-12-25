// Version 2 (life lane): sixty days of a farm in a few seconds. The scheduler fires, says when it is next due, and the
// clock jumps there plus the few milliseconds a real timer is late; every read of the clock costs a little, as it does on
// the server. The live farm wrote 149 `system-stuck` incidents in two months this way: here there must be none, with
// nobody on the farm, with farmers coming and going, and on the owners' own farm (fewer days there: the whole file stays under 20 seconds). What the balloon drops, and for whom,
// is not asked (the rules may change that); that its passes went by is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Engine } from '../server/engine.js';
import { Scheduler } from '../server/scheduler.js';
import { Persist } from '../server/persist.js';
import { loadFarm } from '../server/app.js';
import { validateState } from '../shared/rules/state.js';
import { passOf } from '../shared/rules/actions/crates.js';
import { CRATES } from '../shared/content/index.js';
import { ROOT, T0, makeFarm, mulberry32, tmpDataDir } from './helpers.js';

const DAY = 86_400_000;
const DAYS = 60;
const HOUR = 3_600_000;
const OWNERS = path.join(ROOT, '.scratch/box-save-1223');
const quiet = { log() {}, info() {}, warn() {}, error() {} };
/**
 * Run a farm for `days` days. `visits`: both farmers come three times a day (one of them stays on after the other left),
 * so rules that wait for somebody on the farm run too.
 */
function soak(state, { visits = false, seed = 1, start = T0, days = DAYS } = {}) {
  const rnd = mulberry32(seed);
  const clock = { t: start, now() { const v = this.t; this.t += 1 + Math.floor(rnd() * 2); return v; }, observe() {} };
  const engine = new Engine({ state, server: { clock: {}, clients: {}, auth: {} }, clock, log: quiet, journal: { append: (l) => { ran[l.type] = (ran[l.type] || 0) + 1; } } });
  const ran = {}; const incidents = []; const errors = [];
  engine.log = { ...quiet, error: (...a) => errors.push(a.map(String).join(' ')) };
  engine.incident = (name, d) => incidents.push(`${name} ${d.code} day ${((clock.t - start) / DAY).toFixed(2)}`);
  let online = [];
  engine.facts = { system: () => ({ online }), committed() {}, player: () => ({}) };
  const sched = new Scheduler({ engine, persist: { syncTick() {}, snapshot: async () => {} }, clock, cfg: { snapshotMs: 1e9 }, log: { ...quiet, warn: (m) => errors.push(m) } });
  const pids = Object.keys(state.players);
  const plan = [];
  if (visits) for (let d = 0; d < days; d++) for (const h of [7.5, 13, 20]) {
    const at = start + d * DAY + (h + rnd()) * HOUR;
    plan.push([at, pids], [at + 0.4 * HOUR, pids.slice(0, 1)], [at + 0.7 * HOUR, []]);
  }
  const end = start + days * DAY;
  const first = passOf(start);
  let fires = 0;
  sched.fire();
  while (clock.t < end) {
    assert.ok(++fires < 200_000, `the timer spins: ${fires} looks by day ${((clock.t - start) / DAY).toFixed(1)}`);
    const due = sched.dueAt ?? clock.t + HOUR;
    if (plan.length && plan[0][0] <= due) {
      const [at, here] = plan.shift();
      clock.t = Math.max(clock.t, Math.floor(at));
      const left = online.filter((p) => !here.includes(p));
      online = here;
      for (const pid of left) engine.system('_seen', { pid });
      sched.arm();
      continue;
    }
    // a real timer is one to six milliseconds late, now and then a second (a busy box)
    clock.t = Math.max(clock.t, due) + 1 + Math.floor(rnd() * 6) + (rnd() < 0.01 ? 900 : 0);
    sched.fire();
  }
  sched.stop();
  return { ran, incidents, errors, fires, passes: passOf(clock.t) - first, state: engine.state };
}

function check(r, label, days = DAYS) {
  assert.deepEqual(r.incidents.slice(0, 5), [], `${label}: ${r.incidents.length} incidents`);
  assert.deepEqual(r.errors.slice(0, 3), [], `${label}: errors in the log`);
  assert.ok(Math.abs(r.passes - (days * DAY) / CRATES.everyMs) <= 1, `${label}: ${r.passes} balloon passes went by`);
  assert.ok((r.ran._rollover || 0) >= days - 1, `${label}: ${r.ran._rollover} new days`);
  assert.deepEqual(validateState(r.state), [], `${label}: the farm is whole`);
}

const grown = () => { const s = makeFarm(); s.farm.xp = 60_000; return s; };

test('sixty days alone: every balloon pass, no incident', () => {
  check(soak(grown(), { seed: 3 }), 'nobody there');
});

test('two weeks with farmers coming and going: every balloon pass, no incident', () => {
  const r = soak(grown(), { seed: 4, visits: true, days: 14 });
  check(r, 'visited', 14);
  assert.ok(r.ran._crate > 0, 'the balloon dropped something while they were there');
});

test("five days on a copy of the owners' farm: no incident", { skip: !fs.existsSync(path.join(OWNERS, 'farm.json')) && 'no copy of the owners\' farm here' }, () => {
  const dir = tmpDataDir('soak');
  for (const f of ['farm.json', 'farm.journal.jsonl', 'farm.journal.archive.jsonl']) {
    if (fs.existsSync(path.join(OWNERS, f))) fs.copyFileSync(path.join(OWNERS, f), path.join(dir, f));
  }
  const { savedAt } = JSON.parse(fs.readFileSync(path.join(dir, 'farm.json'), 'utf8'));
  const persist = new Persist(dir, { log: quiet });
  const { engine } = loadFarm(persist, { log: quiet, wall: () => savedAt + 60_000 });
  persist.close?.();
  check(soak(engine.state, { seed: 5, visits: true, start: engine.clock.now() + 1000, days: 5 }), "the owners' farm", 5);
  fs.rmSync(dir, { recursive: true, force: true });
});
