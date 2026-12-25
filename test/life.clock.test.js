// v2, life lane: an absorbed clock step is paid back. The owners' box has no clock battery: every reboot started with an old
// wall clock, network time set it right a minute later, and game time kept the gap: 88 minutes after four reboots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerClock } from '../server/clock.js';
const quiet = { warn() {} };
const T = 1_792_446_000_000;
const MIN = 60_000;

test('a boot with an old wall clock, then network time: game time ends on real time', () => {
  // the farm ran until T; the box reboots, its wall clock starts 28 minutes behind; 40 s later NTP corrects it
  const box = { t: T, mono: 0 };
  const side = { lastNow: T, devOffset: 0 };
  const wall0 = T + 30_000 - 28 * MIN;
  let wall = wall0;
  const k = new ServerClock(side, { wall: () => wall, mono: () => box.mono, log: quiet });
  assert.equal(k.now(), T, 'never back');
  wall += 40_000; box.mono += 40_000;
  assert.equal(k.now(), T + 40_000, 'game time runs on');
  wall += 28 * MIN;                                          // NTP step to the real time
  const real = wall;
  const g = k.now();
  assert.ok(g >= T + 40_000, 'never back');
  assert.ok(Math.abs(g - real) < 60_000, `game time is real time again (ahead by ${((g - real) / MIN).toFixed(1)} min)`);
});

test('the 88 minutes already saved are paid back while nobody is on the farm, never while somebody is', () => {
  let wall = T; let mono = 0;
  const side = { lastNow: T + 5_288_170, devOffset: 5_288_170 };
  const k = new ServerClock(side, { wall: () => wall, mono: () => mono, log: quiet });
  let online = true;
  k.idle = () => !online;
  const run = (ms) => {
    let last = k.now();
    for (let i = 0; i < ms / 1000; i++) {
      wall += 1000;
      mono += 1000;
      const n = k.now();
      assert.ok(n > last, 'game time never stops and never goes back');
      last = n;
    }
    return last;
  };
  const a = k.now();
  assert.equal(run(10 * MIN) - a, 10 * MIN, 'ten real minutes are ten game minutes for a player');
  online = false;
  run(180 * MIN);
  assert.equal(k.now() - wall, 0, 'three idle hours later the farm is on real time');
});

test('a small forward correction and a suspend are not mistaken for a lead: without an offset nothing changes', () => {
  let wall = T; let mono = 0;
  const side = { lastNow: T, devOffset: 0 };
  const k = new ServerClock(side, { wall: () => wall, mono: () => mono, log: quiet });
  k.idle = () => true;
  for (const [w, m] of [[1000, 1000], [3000, 1000], [8 * 3_600_000, 5], [1000, 1000]]) {
    wall += w; mono += m;
    assert.equal(k.now(), wall);
  }
  assert.equal(side.devOffset, 0);
});

test('a dev server keeps its warps: nothing is paid back there', () => {
  let wall = T; let mono = 0;
  const k = new ServerClock({ lastNow: 0, devOffset: 0 }, { dev: true, wall: () => wall, mono: () => mono, log: quiet });
  k.idle = () => true;
  k.warp(3_600_000);
  wall += 3_600_000; mono += 3_600_000;
  assert.equal(k.now(), wall + 3_600_000);
});
