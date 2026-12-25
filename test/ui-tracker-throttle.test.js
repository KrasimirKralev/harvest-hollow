// QA wave 2 CL-06 (ui, proposed by the client fixer): the Goal Tracker re-ranks at most twice a second; a change after a
// quiet half second (a click) re-ranks on the next frame. Since v2 the HUD's beat keeps the promise (ui/beat.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RANK_MS } from '../public/js/ui/tracker.js';
import { createBeat } from '../public/js/ui/beat.js';

test('CL-06: the ranking runs at once after a quiet half second, otherwise once at the trailing edge', () => {
  assert.equal(RANK_MS, 500);
  let t = 0;
  const jobs = [];
  const add = (at, fn) => { jobs.push({ at, fn }); return jobs.length; };
  const run = (to) => {
    for (;;) {
      jobs.sort((a, b) => a.at - b.at);
      if (!jobs.length || jobs[0].at > to) break;
      const j = jobs.shift();
      t = Math.max(t, j.at);
      j.fn();
    }
    t = to;
  };
  const timers = { setTimeout: (fn, ms) => add(t + ms, fn), clearTimeout() {}, setInterval: () => 0, clearInterval() {} };
  const beat = createBeat({ raf: (fn) => add(t + 16, fn), timers, now: () => t });
  const at = [];
  const { soon } = beat.on({ draw: () => { at.push(t); }, every: RANK_MS, priority: 5 });
  soon();
  run(100);
  assert.deepEqual(at, [16], 'the first ranking: right after the next frame');
  run(1000); soon(); run(1100);
  assert.deepEqual(at, [16, 1016], 'a click after a quiet half second: the same');
  run(1040); soon(); run(1500);
  assert.equal(at.length, 2, 'a stroke frame 24 ms later waits');
  run(1600);
  assert.equal(at.length, 3, 'for one trailing ranking');
  assert.ok(at[2] >= 1516 && at[2] <= 1550, `at ${at[2]}`);
  // a 60 fps stroke of 3 s re-ranks at most 2 x 3 + 1 times
  at.length = 0;
  for (let x = 2000; x <= 5000; x += 16) { run(x); soon(); }
  assert.ok(at.length <= 7 && at.length >= 5, `${at.length} rankings in a 3 s stroke`);
});
