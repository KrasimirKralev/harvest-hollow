// Version 2, mechanic M6: Winter Lights (shared/rules/event-view.js, actions/event.js; content festivals.js).
// The window by the farm's clock, one opening a year, flakes from any chore's farm XP, the shared ladder, two farmers
// claiming one step, the snowman, the close that hands over and pays, and the decor's price afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { must, run, plain, T0, coopHarness, sys } from './helpers.js';
import { farmAt, runDue, put, freeSpot, HOUR, DAY } from './helpers/rules-goals.js';
import { CONTENT, FESTIVAL_RULES, decorOf, eHours, levelRow, xpForLevel, validateContent, cloneTables, unlocksAt } from '../shared/content/index.js';
import { validateState } from '../shared/rules/state.js';
import { dayOfCivil, localAt } from '../shared/rules/coop.js';
import { dayIndex } from '../shared/rules/calendar.js';
import { nextSystemDueAt, dueSystemActions } from '../shared/rules/system.js';
import { buyPrice, resaleOf } from '../shared/rules/actions/decor.js';
import { hatOpen, eventView, eventNextAt, eventSale, flakeXp, initialEvent, windowIn } from '../shared/rules/event-view.js';
import { flakesEarned } from '../shared/rules/actions/event.js';
import { creditXp } from '../shared/rules/progress.js';
import { Tx } from '../shared/rules/tx.js';
import { makeCtx } from '../shared/rules/index.js';

const TZ = 'Europe/Sofia';
const at = (y, m, d, hour = 12, tz = TZ) => localAt(tz, dayOfCivil(y, m, d), hour);
const LADDER = CONTENT.festivals.get('winter_lights').ladder;
const TOP = LADDER.at(-1).tickets;
/** Coins the festival paid (ledger) plus the prize pieces in the tray: 0 when it gave nothing. */
const paidByEvent = (s) => Object.values(s.farm.ledger.rows).filter((r) => r.reason === 'event').length
  + Object.keys(s.farm.storage).filter((id) => decorOf(id)?.tier === 'event').length;
const feedOf = (s) => Object.values(s.farm.feed.rows).filter((r) => r.k === 'event');

/** `pid` earns `xp` farm XP with a chore at `now` (the credit every chore ends in). Returns the events. */
function earnXp(s, pid, xp, now) {
  const ctx = makeCtx(s, { now, pid, cid: 'tstcid', seq: 1 });
  const tx = new Tx(s);
  creditXp(tx, ctx, null, xp, { by: pid });
  return tx.events;
}
/** Give `pid` exactly `n` flakes now (as XP). */
const flakes = (s, pid, n, now) => earnXp(s, pid, flakeXp(s) * n, now);
/** A farm at `level` with Winter Lights 2026 open at `now`. */
function openFarm(level = 29, now = at(2026, 12, 20)) {
  const s = farmAt(level);
  runDue(s, now);
  assert.equal(s.farm.event.id, 'winter_lights');
  return s;
}

test('content: one festival plays, the others wait as data; the checks fire on a broken ladder', () => {
  assert.deepEqual([...CONTENT.festivals.values()].filter((f) => f.enabled).map((f) => f.id), ['winter_lights']);
  assert.deepEqual(LADDER.map((s) => s.tickets), [12, 30, 50, 75, 105, 140, 180, 225]);
  const broken = [
    [(t) => { t.festivals.find((f) => f.id === 'winter_lights').ladder[2].tickets = 30; }, 'does not rise'],
    [(t) => { t.festivals.find((f) => f.id === 'winter_lights').ladder[0].give = { decor: 'scarecrow', n: 1 }; }, 'gives nothing'],
    [(t) => { t.festivals.find((f) => f.id === 'winter_lights').last = [2]; }, 'start / last'],
    [(t) => { t.decor.find((d) => d.id === 'sleigh').cost = 0; }, 'festival decor'],
    [(t) => { t.rules.FESTIVAL_RULES.perDay = 0; }, 'FESTIVAL_RULES'],
  ];
  for (const [mutate, want] of broken) {
    const t = cloneTables();
    mutate(t);
    assert.ok(validateContent(t).some((e) => e.includes(want)), want);
  }
  // a festival prize is never announced as something the store unlocks
  for (let L = 1; L <= 40; L++) assert.ok(!unlocksAt(L).some((u) => decorOf(u.id)?.tier === 'event'));
});

test('the window is farm time: it opens at the first midnight and closes after the last day, in any zone', () => {
  for (const tz of ['Europe/Sofia', 'America/Los_Angeles', 'Pacific/Auckland', 'Asia/Kolkata', 'UTC']) {
    const s = farmAt(10);
    s.meta.tz = tz;
    const open = localAt(tz, dayOfCivil(2026, 12, 15), 0);
    const end = localAt(tz, dayOfCivil(2027, 2, 1), 0);
    runDue(s, open - 1);
    assert.equal(s.farm.event.id, null, `${tz}: not a second early`);
    assert.equal(eventNextAt(s, open - DAY * 30), open, `${tz}: the timer knows the first midnight`);
    assert.ok(nextSystemDueAt(s, open - 1) <= open, tz);
    assert.ok(runDue(s, open).includes('_event'), `${tz}: opens at midnight`);
    assert.deepEqual([s.farm.event.id, s.farm.event.y], ['winter_lights', 2026]);
    assert.equal(eventNextAt(s, open), end, `${tz}: then it knows the end`);
    runDue(s, end - 1);
    assert.equal(s.farm.event.id, 'winter_lights', `${tz}: open to the last second of 31 January`);
    assert.ok(runDue(s, end).includes('_event'));
    assert.equal(s.farm.event.id, null);
    assert.deepEqual(s.farm.event.past, { winter_lights: 2026 });
  }
});

test('it opens once: never again in the same window, and by itself the next year', () => {
  const s = openFarm();
  runDue(s, at(2027, 2, 1, 0));
  assert.equal(s.farm.event.id, null);
  // the farm day steps back into January (a changed time zone): the closed window stays closed
  assert.deepEqual(dueSystemActions(s, at(2027, 1, 31, 23)).filter((d) => d.type === '_event'), []);
  assert.equal(eventNextAt(s, at(2027, 2, 1)), at(2027, 12, 15, 0));
  assert.ok(runDue(s, at(2027, 12, 15, 0)).includes('_event'));
  assert.deepEqual([s.farm.event.id, s.farm.event.y, s.farm.event.n], ['winter_lights', 2027, 0]);
  // a farm asleep from one January to the next December closes the old one and opens the new one in one action
  const t = openFarm(29, at(2027, 1, 5));
  flakes(t, 'p1', 12, at(2027, 1, 5));
  assert.equal(runDue(t, at(2027, 12, 24)).filter((x) => x === '_event').length, 1);
  assert.deepEqual([t.farm.event.y, t.farm.event.n, t.farm.event.past.winter_lights], [2027, 0, 2026]);
  assert.equal(t.farm.storage.light_string, 2, 'the step reached in January was handed over');
  assert.deepEqual(validateState(t), []);
});

test('a farm below the level waits; it opens on the action after the level-up', () => {
  const now = at(2026, 12, 20);
  const s = farmAt(FESTIVAL_RULES.unlock - 1);
  assert.ok(!runDue(s, now).includes('_event'));
  assert.equal(run(s, 'eventPrize', { n: 1 }, { now }).code, 'LOCKED');
  assert.equal(run(s, 'eventSnow', {}, { now }).code, 'LOCKED');
  assert.equal(eventNextAt(s, now), Infinity);
  assert.deepEqual([eventView(s, now).open, eventView(s, now).unlocked], [false, false]);
  s.farm.xp = xpForLevel(FESTIVAL_RULES.unlock);
  assert.equal(nextSystemDueAt(s, now), now);
  assert.ok(runDue(s, now).includes('_event'));
});

test('a window that passed while the farm was closed never opened: nothing owed, nothing sold', () => {
  const s = farmAt(29);
  runDue(s, at(2026, 12, 14));
  runDue(s, at(2027, 2, 20));
  assert.deepEqual(s.farm.event, initialEvent());
  assert.equal(paidByEvent(s), 0);
  assert.equal(buyPrice(s, 'sleigh').code, 'LOCKED');
  assert.equal(feedOf(s).length, 0);
});

test('nobody played: it opens and closes, and that is all', () => {
  const s = farmAt(29);
  runDue(s, at(2026, 12, 14));
  for (let d = 0; d < 52; d++) runDue(s, at(2026, 12, 14) + d * DAY);
  assert.deepEqual([s.farm.event.id, s.farm.event.past.winter_lights], [null, 2026]);
  assert.equal(paidByEvent(s), 0);
  assert.deepEqual(feedOf(s).map((r) => r.what), ['open'], 'a line that it began, none that it paid');
});

test('flakes: one per E/160 farm XP, 20 a farmer a day, what is over the day is gone, a new day starts at 0', () => {
  const now = at(2026, 12, 20);
  const s = openFarm(29, now);
  assert.equal(flakeXp(s), Math.floor(levelRow(29).E / 160));
  assert.equal(flakeXp(s), 1312);
  assert.deepEqual(earnXp(s, 'p1', 1311, now).filter((e) => e.e === 'flakes'), []);
  assert.equal(s.farm.event.frac.p1, 1311);
  const ev = earnXp(s, 'p1', 1, now).find((e) => e.e === 'flakes');
  assert.deepEqual([ev.pid, ev.n, ev.total, ev.today], ['p1', 1, 1, 1]);
  assert.equal(s.farm.event.frac.p1, 0);
  flakes(s, 'p1', 40, now);
  assert.deepEqual([s.farm.event.n, s.farm.event.today.p1, s.farm.event.frac.p1], [20, 20, 0], 'capped, nothing banked');
  const same = plain(s.farm.event);
  flakes(s, 'p1', 5, now);
  assert.deepEqual(plain(s.farm.event), same, 'past the allowance nothing is written');
  flakes(s, 'p2', 7, now);
  assert.deepEqual([s.farm.event.n, s.farm.event.today.p2], [27, 7], 'the partner has their own allowance');
  assert.deepEqual(eventView(s, now).left, { p1: 0, p2: 13 });
  const next = now + DAY;
  assert.deepEqual(eventView(s, next).today, { p1: 0, p2: 0 });
  flakes(s, 'p1', 3, next);
  assert.deepEqual([s.farm.event.n, plain(s.farm.event.today)], [30, { p1: 3 }]);
  assert.deepEqual(validateState(s), []);
});

test('flakes: an hour of play makes about 20 at every level (the level\'s own hourly XP)', () => {
  for (const L of [5, 10, 20, 29, 40]) {
    const s = openFarm(L);
    const hour = Math.floor(levelRow(L).E / 8);          // E(L) / 8 = the XP of an hour (GDD §4.6)
    const n = Math.floor(hour / flakeXp(s));
    assert.ok(n >= 19 && n <= 20, `L${L}: ${n}`);
  }
});

test('flakes come from any chore: a harvest stroke writes them once, however many plots', () => {
  const now = at(2026, 12, 20);
  const s = farmAt(29);
  const ids = Array.from({ length: 12 }, () => put(s, 'plot', {
    crop: { def: 'pumpkin', plantedAt: now - 9 * HOUR, readyAt: now - HOUR, by: 'p1', cycle: 0, cut: 0 } }));
  runDue(s, now);
  const xp = s.farm.xp;
  const r = must(s, 'harvest', { ids }, { now });
  const earned = s.farm.xp - xp;
  const total = r.tx.events.filter((e) => e.e === 'flakes');
  assert.equal(total.length <= 1, true);
  assert.equal(s.farm.event.n * 1312 + s.farm.event.frac.p1, earned, 'all of the stroke\'s farm XP counts');
  assert.ok(r.tx.ops.filter((o) => o.p[1] === 'event').length <= 4, 'a few writes for the whole stroke');
});

test('the ladder is the farm\'s: a farmer alone needs 12 days, the farm stops counting at the last step', () => {
  const start = at(2026, 12, 15);
  const s = openFarm(29, start);
  let days = 0;
  const steps = [];
  while (s.farm.event.n < TOP) {
    const now = start + days * DAY;
    runDue(s, now);
    for (const e of flakes(s, 'p1', 25, now)) if (e.e === 'eventStep') steps.push(e.step);
    days++;
  }
  assert.equal(days, 12);
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(s.farm.event.n, TOP);
  flakes(s, 'p2', 20, start + 12 * DAY);
  assert.equal(s.farm.event.n, TOP);
  const v = eventView(s, start + 12 * DAY);
  assert.deepEqual([v.done, v.claimable, v.next, v.leftoverCoins, v.left.p2], [true, 8, null, 0, 0]);
});

test('a system action\'s XP makes no flakes, and no XP counts outside the window', () => {
  const s = openFarm();
  const ctx = makeCtx(s, { now: at(2026, 12, 21), pid: 'sys', cid: 'sys', seq: 1 });
  const tx = new Tx(s);
  creditXp(tx, ctx, null, 50_000);
  flakesEarned(tx, ctx, 'sys', 50_000);
  assert.equal(s.farm.event.n, 0);
  flakes(s, 'p1', 5, at(2027, 2, 1));                    // over, `_event` has not run yet
  assert.equal(s.farm.event.n, 0);
});

test('prizes: each reached step once, for the farm; the hat opens the wardrobe; the Acorns are paid', () => {
  const now = at(2026, 12, 20);
  const s = openFarm(29, now);
  s.farm.event.n = TOP;
  const acorns = s.farm.wallet.acorns;
  assert.equal(run(s, 'setAvatar', { hat: 'hat_knitted' }, { now }).code, 'LOCKED');
  assert.equal(hatOpen(s, 'hat_knitted'), false);
  assert.equal(hatOpen(s, 'beanie'), true);
  for (const step of LADDER) {
    const r = must(s, 'eventPrize', { n: step.step }, { now, pid: step.step % 2 ? 'p1' : 'p2' });
    const ev = r.tx.events.find((e) => e.e === 'eventPrize');
    assert.deepEqual(ev.reward, step.give, `step ${step.step}`);
    assert.equal(run(s, 'eventPrize', { n: step.step }, { now, pid: 'p2' }).code, 'ALREADY_DONE');
  }
  assert.deepEqual(Object.fromEntries(LADDER.filter((x) => x.give.decor).map((x) => [x.give.decor, s.farm.storage[x.give.decor]])),
    { light_string: 2, snowman_3: 1, sleigh: 1, holiday_tree: 1, lantern_post: 2, ice_rink: 1 });
  assert.equal(s.farm.wallet.acorns, acorns + 10);
  for (const pid of ['p1', 'p2']) must(s, 'setAvatar', { hat: 'hat_knitted' }, { now, pid });
  assert.equal(run(s, 'eventPrize', { n: 9 }, { now }).code, 'NOT_READY');
  assert.deepEqual(validateState(s), []);
});

test('two farmers take the same step in the same second: one prize, and the later one hears who was first', () => {
  const clock = { t: at(2026, 12, 20), now() { return this.t; }, advance(ms) { this.t += ms; }, set(v) { this.t = v; }, observe() {} };
  const h = coopHarness({ clock });
  h.state.farm.xp = xpForLevel(29);
  h.engine.runDue();
  h.state.farm.event.n = 12;
  for (const c of [h.a, h.b]) { c.toClient.length = 0; c.store.reset(h.welcome(c)); }
  h.a.store.act('eventPrize', { n: 1 });
  h.b.store.act('eventPrize', { n: 1 });
  h.deliverToServer(h.b);
  h.deliverToServer(h.a);
  const rej = h.a.toClient.find((m) => m.t === 'rej');
  assert.deepEqual([rej.code, rej.by], ['ALREADY_DONE', 'p2']);
  h.flush();
  assert.equal(h.state.farm.storage.light_string, 2);
  assert.equal(h.state.farm.event.got['1'], 'p2');
  for (const c of [h.a, h.b]) assert.deepEqual(plain(c.store.state), plain(h.state), 'both screens agree');
});

test('the snowman: a ball a day each, two farmers in two days, one alone in three; Hearts for both', () => {
  const start = at(2026, 12, 20);
  const s = openFarm(29, start);
  must(s, 'eventSnow', {}, { now: start });
  assert.equal(run(s, 'eventSnow', {}, { now: start + HOUR }).code, 'COOLDOWN');
  must(s, 'eventSnow', {}, { now: start, pid: 'p2' });
  assert.deepEqual(eventView(s, start).snow, { n: 2, parts: 3, by: ['p1', 'p2'], done: false, can: { p1: false, p2: false } });
  const hearts = [s.players.p1.hearts, s.players.p2.hearts];
  const r = must(s, 'eventSnow', {}, { now: at(2026, 12, 21, 0), pid: 'p2' });
  assert.equal(r.tx.events.find((e) => e.e === 'snowBall').done, true);
  assert.deepEqual([s.players.p1.hearts - hearts[0], s.players.p2.hearts - hearts[1]], [3, 3]);
  assert.equal(run(s, 'eventSnow', {}, { now: start + 5 * DAY }).code, 'ALREADY_DONE');
  assert.deepEqual(validateState(s), []);
  const alone = openFarm(29, start);
  for (let d = 0; d < 3; d++) must(alone, 'eventSnow', {}, { now: start + d * DAY });
  assert.equal(eventView(alone, start + 2 * DAY).snow.done, true);
  // the snowman melts with the festival
  runDue(alone, at(2027, 2, 1));
  assert.equal(alone.farm.event.snow.n, 0);
});

test('the end: reached prizes are handed over, the flakes past them become coins, the decor goes on sale', () => {
  const now = at(2027, 1, 30);
  const s = openFarm(29, now);
  s.farm.event.n = 88;                                   // step 4 at 75, 13 flakes on
  must(s, 'eventPrize', { n: 2 }, { now });
  assert.equal(eventView(s, now).leftoverCoins, eHours(29, 50 * 13));
  const coins = s.farm.wallet.coins;
  const due = dueSystemActions(s, at(2027, 2, 1, 0)).find((d) => d.type === '_event');
  const r = sys(s, due.type, due.args, at(2027, 2, 1, 0));
  const ev = r.tx.events.find((e) => e.e === 'eventClosed');
  assert.deepEqual([ev.steps, ev.auto, ev.coins], [4, 3, eHours(29, 650)]);
  assert.equal(s.farm.wallet.coins - coins, 13_650);
  assert.deepEqual([s.farm.storage.light_string, s.farm.storage.snowman_3, s.farm.storage.sleigh, s.farm.storage.holiday_tree],
    [2, 1, 1, undefined]);
  assert.equal(hatOpen(s, 'hat_knitted'), true, 'the hat stays won');
  assert.deepEqual(feedOf(s).at(-1), { k: 'event', what: 'end', id: 'winter_lights', n: 4, q: 3, c: 13_650,
    at: at(2027, 2, 1, 0), by: 'sys' });
  assert.equal(run(s, 'eventPrize', { n: 5 }, { now: at(2027, 2, 1, 1) }).code, 'ALREADY_DONE');
  // every piece can be bought now, unreached ones too
  for (const d of CONTENT.decor.values()) if (d.tier === 'event') assert.deepEqual(buyPrice(s, d.id), { coins: d.cost, acorns: 0, code: null });
  assert.deepEqual(validateState(s), []);
});

test('sale: during the festival only what the farm has taken; bought pieces sell for half, prizes for nothing', () => {
  const now = at(2026, 12, 20);
  const s = openFarm(29, now);
  s.farm.wallet.coins = 1_000_000;
  s.farm.event.n = 80;
  assert.equal(buyPrice(s, 'light_string').code, 'LOCKED', 'reached is not taken yet');
  must(s, 'eventPrize', { n: 1 }, { now });
  assert.equal(buyPrice(s, 'light_string').code, null);
  // a prize stands on the farm like any decor and was a gift: it sells for nothing; a bought one sells for half
  const [x, z] = freeSpot(s, decorOf('light_string'));
  const got = must(s, 'place', { def: 'light_string', x, z, rot: 0 }, { now }).tx.events.find((e) => e.e === 'placed');
  assert.equal(resaleOf(s.farm.objects[got.id], now).coins, 0);
  delete s.farm.storage.light_string;
  const [x2, z2] = freeSpot(s, decorOf('light_string'));
  const coins = s.farm.wallet.coins;
  const own = must(s, 'place', { def: 'light_string', x: x2, z: z2, rot: 0 }, { now }).tx.events.find((e) => e.e === 'placed');
  assert.equal(coins - s.farm.wallet.coins, 2400);
  assert.equal(resaleOf(s.farm.objects[own.id], now + HOUR).coins, 1200);
  assert.equal(eventSale(s, decorOf('sleigh')), false);
  assert.equal(eventSale(s, decorOf('scarecrow')), false);
});

test('switched off in the middle: it closes at once and pays what was reached', () => {
  const now = at(2026, 12, 20);
  const s = openFarm(29, now);
  s.farm.event.n = 12;
  const f = CONTENT.festivals.get('winter_lights');
  Map.prototype.set.call(CONTENT.festivals, 'winter_lights', { ...f, enabled: false });
  try {
    assert.ok(runDue(s, now).includes('_event'));
    assert.equal(s.farm.event.id, null);
    assert.equal(s.farm.storage.light_string, 2);
    assert.equal(eventView(s, now), null);
    assert.equal(eventNextAt(s, now), Infinity);
    assert.deepEqual(validateState(s), []);
  } finally {
    Map.prototype.set.call(CONTENT.festivals, 'winter_lights', f);
  }
});

test('the next year: the hat the farm has already pays Acorns instead', () => {
  const s = openFarm();
  s.farm.event.hats = { hat_knitted: 1 };
  s.farm.event.n = 50;
  const acorns = s.farm.wallet.acorns;
  const r = must(s, 'eventPrize', { n: 3 }, { now: at(2026, 12, 20) });
  assert.deepEqual(r.tx.events.find((e) => e.e === 'eventPrize').reward, { acorns: 3 });
  assert.equal(s.farm.wallet.acorns, acorns + 3);
});

test('validateState names a broken event; a save without one is fine until the backfill', () => {
  const broken = [
    (e) => { e.n = -1; }, (e) => { e.id = 'nope'; }, (e) => { e.today = { p9: 1 }; }, (e) => { e.got = { 8: 'p1' }; },
    (e) => { e.snow.n = 4; }, (e) => { e.snow.by = []; e.snow.n = 1; }, (e) => { e.extra = 1; }, (e) => { delete e.past; },
    (e) => { e.hats = { beanie: 1 }; }, (e) => { e.past = { nope: 2026 }; }, (e) => { e.frac = { p1: 1.5 }; },
  ];
  for (const f of broken) {
    const s = openFarm();
    f(s.farm.event);
    assert.deepEqual(validateState(s), ['farm.event'], String(f));
  }
  const s = openFarm();
  delete s.farm.event;
  assert.deepEqual(validateState(s), []);
});

test('48 days: the view counts them down', () => {
  const f = CONTENT.festivals.get('winter_lights');
  const w = windowIn(f, 2026);
  assert.equal(w.to - w.from + 1, f.days);
  const s = openFarm();
  assert.equal(eventView(s, at(2026, 12, 15)).daysLeft, 48);
  assert.equal(eventView(s, at(2027, 1, 31, 23)).daysLeft, 1);
  assert.equal(dayIndex(eventView(s, at(2026, 12, 24)).endsAt, TZ), dayOfCivil(2027, 2, 1));
  assert.ok(T0 < at(2026, 12, 15, 0), 'the other tests\' clock is before the window');
});
