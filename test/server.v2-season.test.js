// Version 2's season lane on a real server and on old saves: Winter Lights opens at farm midnight on a running server,
// survives a crash in the middle (the journal alone brings it back), and an old save meets the festival once when it is
// opened inside the window and never when it is opened after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { testServer, join, tmpDataDir, plain, must } from './helpers.js';
import { runDue } from './helpers/rules-goals.js';
import { at } from './helpers/v2-season.js';
import { backfill } from '../server/migrations.js';
import { farmMethods } from '../server/farm-host.js';
import { validateState } from '../shared/rules/state.js';
import { initialEvent, eventView } from '../shared/rules/event-view.js';
import { wagonDeals } from '../shared/rules/wagon-view.js';
import { civilOf, dayOf, dayOfCivil, localAt } from '../shared/rules/coop.js';
import { xpForLevel } from '../shared/content/index.js';
import { MSG } from '../shared/net/protocol.js';

const load = () => JSON.parse(readFileSync(new URL('./fixtures/save-m1a-l12.json', import.meta.url), 'utf8'));

test('a running server opens the festival at farm midnight; a crash in the middle loses nothing; a boot after it closes', async () => {
  const s1 = await testServer({ keep: true });
  const crash = tmpDataDir('crash');
  try {
    const { engine, clock } = s1.hh;
    const dev = farmMethods(s1.hh);
    const tz = engine.state.meta.tz;
    // the next 14 December, 23:59, whatever today is (game time only moves forward)
    const y0 = civilOf(dayOf(engine.state, clock.now()));
    const y = [y0.y, y0.y + 1].find((yy) => localAt(tz, dayOfCivil(yy, 12, 14), 0) > clock.now());
    dev.devWarp(localAt(tz, dayOfCivil(y, 12, 15), 0) - 60_000 - clock.now());
    const { c } = await join(s1.port, 'p1', 'Rowan');
    engine.state.farm.xp = xpForLevel(12);
    await dev.devSave();                                   // the level is set by hand: only a snapshot knows it
    assert.notEqual(engine.state.farm.event.y, y);
    const has = (e) => (m) => m.t === MSG.DELTA && m.ev.some((x) => x.e === e);
    dev.devWarp(61_000);
    const opened = await c.next(has('eventOpened'));
    assert.equal(opened.by, 'sys');
    assert.deepEqual([engine.state.farm.event.id, engine.state.farm.event.y], ['winter_lights', y]);
    c.send({ t: 'act', seq: 1, type: 'eventSnow', args: {} });
    await c.next(has('snowBall'));
    const before = plain(engine.state.farm.event);
    assert.equal(before.snow.n, 1);
    fs.cpSync(s1.dataDir, crash, { recursive: true });      // the disk as a power cut leaves it: no final snapshot
    c.close();
    await s1.close();
    const s2 = await testServer({ dataDir: crash, keep: true });
    try {
      const e2 = s2.hh.engine;
      assert.deepEqual(plain(e2.state.farm.event), before);
      // asleep to the middle of February: the next boot's catch-up closes it once
      farmMethods(s2.hh).devWarp(65 * 86_400_000);
      assert.equal(e2.state.farm.event.id, null);
      assert.deepEqual(plain(e2.state.farm.event.past), { winter_lights: y });
    } finally {
      await s2.close();
    }
  } finally {
    await s1.close();
    fs.rmSync(s1.dataDir, { recursive: true, force: true });
    fs.rmSync(crash, { recursive: true, force: true });
  }
});

test("the merchant's wagon on a server: both farmers see one deal and buy it once each; a restart keeps who has it", async () => {
  const s1 = await testServer({ keep: true });
  const crash = tmpDataDir('crash-wagon');
  try {
    const { engine, clock } = s1.hh;
    engine.state.farm.xp = xpForLevel(20);
    engine.state.farm.wallet.coins = 2_000_000;
    await farmMethods(s1.hh).devSave();
    const a = (await join(s1.port, 'p1', 'Rowan')).c;
    const b = (await join(s1.port, 'p2', 'Mia')).c;
    const deals = wagonDeals(engine.state, clock.now());
    const buy = (c, seq) => c.send({ t: 'act', seq, type: 'wagonBuy', args: { day: deals[0].day, confirm: ['BIG_SPEND'] } });
    const bought = (by) => (m) => m.t === MSG.DELTA && m.ev.some((x) => x.e === 'wagonBought' && x.by === by);
    // both in the same moment, p1 twice (a double tap): two purchases, two payments
    buy(a, 1); buy(b, 1); buy(a, 2);
    await Promise.all([a.next(bought('p1')), a.next(bought('p2')), b.next(bought('p2'))]);
    await a.next((m) => m.seq === 2 && m.code === 'ALREADY_DONE');
    assert.equal(engine.state.farm.wallet.coins, 2_000_000 - 2 * deals[0].coins);
    assert.deepEqual(plain(engine.state.farm.wagon.got), { [deals[0].day]: { p1: true, p2: true } });
    fs.cpSync(s1.dataDir, crash, { recursive: true });
    a.close(); b.close();
    await s1.close();
    const s2 = await testServer({ dataDir: crash, keep: true });
    try {
      const again = wagonDeals(s2.hh.engine.state, s2.hh.clock.now());
      assert.deepEqual(again.map((d) => [d.day, d.id, plain(d.give)]), deals.map((d) => [d.day, d.id, plain(d.give)]));
      assert.deepEqual(again[0].got, { p1: true, p2: true });
    } finally {
      await s2.close();
    }
  } finally {
    await s1.close();
    fs.rmSync(s1.dataDir, { recursive: true, force: true });
    fs.rmSync(crash, { recursive: true, force: true });
  }
});

test('an old save opened inside the window: backfilled, the festival opens on the first pass, once', () => {
  const { state } = load();
  const now = at(2026, 12, 24, 9);
  const filled = backfill(state, { now, tz: 'Europe/Sofia' });
  assert.ok(filled.includes('farm.event') && filled.includes('farm.wagon'));
  assert.deepEqual(state.farm.event, initialEvent());
  assert.equal(runDue(state, now).filter((t) => t === '_event').length, 1);
  assert.equal(eventView(state, now).open, true);
  assert.equal(eventView(state, now).daysLeft, 39);
  assert.ok(!runDue(state, now + 3_600_000).includes('_event'));
  must(state, 'eventSnow', {}, { now });
  assert.deepEqual(validateState(state), []);
  // the partner's catch-up of the rest of the window, day by day, without a restart
  for (let d = 0; d < 45; d++) runDue(state, now + d * 86_400_000);
  assert.deepEqual([state.farm.event.id, state.farm.event.past.winter_lights], [null, 2026]);
  assert.deepEqual(validateState(state), []);
});

test('an old save opened after the window: no festival, nothing owed, and the next December plays', () => {
  const { state } = load();
  const now = at(2027, 2, 3);
  backfill(state, { now, tz: 'Europe/Sofia' });
  assert.ok(!runDue(state, now).includes('_event'));
  assert.deepEqual(state.farm.event, initialEvent());
  assert.ok(runDue(state, at(2027, 12, 16)).includes('_event'));
  assert.equal(state.farm.event.y, 2027);
  assert.deepEqual(validateState(state), []);
});
