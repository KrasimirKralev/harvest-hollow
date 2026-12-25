// Version 2, scope decision 1 (M0): the balloon drops crates only while a farmer is on the farm or was there within the
// last CRATES.keepMs. An absence is worth its first evening, never 80,000 coins a day; everything else stays pinned (two
// crates wait at most, an unopened one goes to the Barn with its loot). Driven through the real engine loop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CRATES } from '../shared/content/index.js';
import { runAction, makeCtx } from '../shared/rules/index.js';
import { dueSystemActions, nextSystemDueAt } from '../shared/rules/system.js';
import { validateState } from '../shared/rules/state.js';
import { passOf, dropMomentOf, cratesOn, crateWork, crateNextAt, someoneAround, aroundUntil } from '../shared/rules/actions/crates.js';
import { ERR } from '../shared/net/protocol.js';
import { Engine } from '../server/engine.js';
import { Together } from '../server/together.js';
import { T0, plain, sys, fakeClock } from './helpers.js';
import { farmAt, evs, HOUR, MIN } from './helpers/rules.js';

const DAY = 24 * HOUR;

/** An engine on `state` whose online list is `who.list`; every stuck system action or logged error fails the test. */
function live(state, now) {
  const clock = fakeClock(now);
  const who = { list: [] };
  const bad = [];
  const log = { error: (...m) => bad.push(m.map(String).join(' ')), warn: (...m) => bad.push(m.map(String).join(' ')), info() {}, log() {} };
  const engine = new Engine({ state, server: { clock: { lastNow: 0 }, clients: {}, auth: {} }, clock, log });
  engine.facts = new Together({ online: () => who.list });
  const lines = [];
  engine.journal = { append: (l) => lines.push(JSON.parse(JSON.stringify(l))) };
  /** Run every system action up to `until`, exactly as the server's one timer does. Returns the number of wake-ups. */
  const runTo = (until) => {
    let wakes = 0;
    for (;;) {
      const env = engine.dueEnv(clock.now());
      const t = nextSystemDueAt(state, clock.now(), env);
      if (!(t <= until)) break;
      clock.set(Math.max(clock.now(), t));
      const n = engine.runDue();
      assert.ok(n > 0, `nextSystemDueAt said ${t} but nothing ran (the two answers disagree)`);
      assert.ok(++wakes < 100_000);
    }
    clock.set(until);
    return wakes;
  };
  return { engine, clock, who, bad, lines, runTo };
}

test('M0: the predicate: online now, or gone for at most keepMs; unknown presence never counts as present', () => {
  const s = farmAt(12);
  for (const p of Object.values(s.players)) p.lastSeenAt = T0;
  assert.equal(aroundUntil(s, { online: [] }), T0 + CRATES.keepMs);
  assert.equal(aroundUntil(s, { online: ['p2'] }), Infinity);
  assert.equal(aroundUntil(s, { online: ['p9'] }), T0 + CRATES.keepMs, 'a pid that is no farmer here');
  assert.equal(someoneAround(s, T0 + CRATES.keepMs, { online: [] }), true);
  assert.equal(someoneAround(s, T0 + CRATES.keepMs + 1, { online: [] }), false);
  assert.equal(someoneAround(s, T0 + CRATES.keepMs + 1), false, 'no facts: only lastSeenAt counts');
  s.players.p2.lastSeenAt = T0 + HOUR;
  assert.equal(aroundUntil(s, {}), T0 + HOUR + CRATES.keepMs, 'the later of the two farmers');
});

test('M0: due and next-due agree at every minute of an absence, and the action clears what it was asked for', () => {
  const s = farmAt(12);
  for (const p of Object.values(s.players)) p.lastSeenAt = T0;
  const env = { online: [] };
  for (let now = T0; now < T0 + 14 * HOUR; now += MIN) {
    const due = dueSystemActions(s, now, env).find((d) => d.type === '_crate');
    assert.deepEqual(due?.args ?? null, crateWork(s, now, env));
    if (due) {
      const r = sys(s, '_crate', due.args, now);
      assert.equal(r.ok, true, r.code);
      assert.equal(crateWork(s, now, env), null, 'done once');
    }
    const next = crateNextAt(s, now, env);
    assert.ok(next > now);
    if (next !== Infinity) assert.ok(crateWork(s, next, env), 'the moment it named has work');
  }
  assert.equal(cratesOn(s).length, 0);
  assert.equal(crateNextAt(s, T0 + 14 * HOUR, env), Infinity, 'an empty farm asks for no timer');
  // back again: the newest pass is handled at once, one crate at most
  const back = { online: ['p1'] };
  assert.deepEqual(crateWork(s, T0 + 14 * HOUR, back), {});
  sys(s, '_crate', {}, T0 + 14 * HOUR);
  assert.ok(cratesOn(s).length <= 1);
  assert.equal(s.farm.crates.k, passOf(T0 + 14 * HOUR));
});

test('M0: 60 days with nobody there: at most two crates paid, nothing earned after the first evening, no incident', () => {
  for (const seed of [3, 11]) {
    const s = farmAt(24, { seed });
    for (const p of Object.values(s.players)) p.lastSeenAt = T0;
    const h = live(s, T0);
    const n0 = s.farm.crates.n;
    h.runTo(T0 + 9 * HOUR);
    assert.ok(s.farm.crates.n > n0, 'the first evening still brings a crate');
    assert.equal(cratesOn(s).length, 0, 'every one of them is in the Barn: no build spot stays blocked');
    const crates = () => h.lines.filter((l) => l.type === '_crate').length;
    const before = { xp: s.farm.xp, n: s.farm.crates.n, coins: s.farm.wallet.coins, inv: plain(s.farm.inventory), lines: crates() };
    h.runTo(T0 + 60 * DAY);
    assert.equal(s.farm.crates.n, before.n);
    assert.equal(crates(), before.lines, 'the journal gets no crate line from an empty farm');
    assert.equal(s.farm.xp, before.xp);
    assert.equal(s.farm.wallet.coins, before.coins, 'not one coin after the first evening');
    assert.deepEqual(plain(s.farm.inventory), before.inv);
    assert.deepEqual(h.bad, []);
    assert.deepEqual(validateState(s, { now: h.clock.now() }), []);
  }
});

test('M0: a farmer who stays for nine hours gets crates the whole time (lastSeenAt is stamped only when they leave)', () => {
  const s = farmAt(24);
  for (const p of Object.values(s.players)) p.lastSeenAt = T0 - 3 * DAY;
  const h = live(s, T0);
  h.who.list = ['p1'];
  h.engine.client('aaaaaa', 'p1', T0);
  let late = 0;
  for (let t = T0; t <= T0 + 9 * HOUR; t += 10 * MIN) {
    h.runTo(t);
    for (const id of cratesOn(s)) {
      const r = h.engine.act({ pid: 'p1', cid: 'aaaaaa' }, { seq: 1 + h.engine.v, type: 'openCrate', args: { id } });
      assert.equal(r, null, r && r.code);
      if (t > T0 + 5 * HOUR) late++;
    }
  }
  assert.ok(late >= 3, `${late} crates in the last four hours`);
  // the moment they leave, `_seen` stamps lastSeenAt: the evening runs on for keepMs from there
  h.who.list = [];
  h.engine.system('_seen', { pid: 'p1' });
  assert.equal(aroundUntil(s, { online: [] }), h.clock.now() + CRATES.keepMs);
  assert.deepEqual(h.bad, []);
});

test('M0: a journal replays exactly, a line from before version 2 included (`{}` on a farm nobody is on still drops)', () => {
  const s = farmAt(24);
  for (const p of Object.values(s.players)) p.lastSeenAt = T0;
  const start = plain(s);
  const h = live(s, T0);
  h.runTo(T0 + 30 * HOUR);
  assert.ok(h.lines.some((l) => l.type === '_crate' && l.args.away), 'some lines say "nobody around"');
  const twin = new Engine({ state: structuredClone(start), server: { clock: { lastNow: 0 }, clients: {}, auth: {} }, clock: fakeClock(T0),
    log: { error() {}, warn() {}, info() {}, log() {} } });
  for (const l of h.lines) twin.replay(l);
  assert.deepEqual(plain(twin.state), plain(s));
  // before version 2 an empty farm journaled `_crate {}`: it must drop on replay as it did then
  const old = farmAt(24);
  for (const p of Object.values(old.players)) p.lastSeenAt = T0 - 30 * DAY;
  let dropped = 0;
  let now = T0;
  for (let k = passOf(T0) + 1; k < passOf(T0) + 40 && !dropped; k++) {
    now = dropMomentOf(k);
    const r = runAction(old, { type: '_crate', args: {} }, makeCtx(old, { now, pid: 'sys', cid: 'sys', seq: k, ext: { online: [] } }));
    assert.equal(r.ok, true, r.code);
    dropped += evs(r, 'crateDropped').length;
  }
  assert.equal(dropped, 1);
  assert.equal(sys(old, '_crate', { away: true }, now).code, ERR.ALREADY_DONE, 'nothing expired: nothing to do');
});
