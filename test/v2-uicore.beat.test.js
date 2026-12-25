// v2 S2 (ui/beat.js): the act's frame belongs to the world, the coins and the XP; the rest of the HUD draws after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBeat, BEAT } from '../public/js/ui/beat.js';

/** A clock with frames of 16 ms and timers; `cost(ms)` is work that takes time. */
function clock() {
  let t = 1000;
  let id = 0;
  const jobs = [];
  const add = (at, fn) => { jobs.push({ at, fn, id: ++id }); return id; };
  const c = {
    now: () => t,
    raf: (fn) => add(Math.floor(t / 16 + 1) * 16, fn),
    timers: {
      setTimeout: (fn, ms) => add(t + Math.max(0, ms || 0), fn),
      clearTimeout: (n) => { const i = jobs.findIndex((j) => j.id === n); if (i >= 0) jobs.splice(i, 1); },
      setInterval: () => 0, clearInterval() {},
    },
    cost: (ms) => { t += ms; },
    run(ms) {
      const end = t + ms;
      for (;;) {
        jobs.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!jobs.length || jobs[0].at > end) break;
        const j = jobs.shift();
        t = Math.max(t, j.at);
        j.fn();
      }
      t = Math.max(t, end);
    },
  };
  return c;
}
function store() {
  const fns = new Set();
  return {
    on: (n, fn) => { fns.add(fn); return () => fns.delete(fn); },
    subscribe(topic, fn) { return this.on('change', (ch) => { if (ch.topics.has(topic) || ch.topics.has('*')) fn(ch); }); },
    say(topics, source = 'local') { for (const f of [...fns]) f({ topics: new Set(topics), ids: new Set(), source }); },
  };
}
const make = () => { const c = clock(); const s = store(); const b = createBeat({ raf: c.raf, timers: c.timers, now: c.now }); b.attach(s); return { c, s, b }; };

test('priority 0 draws in the next frame, the rest after it; one draw per beat however many changes came', () => {
  const { c, s, b } = make();
  const seen = [];
  b.on({ topics: ['wallet'], priority: 0, draw: (ch) => seen.push(['coins', c.now(), ch.local]) });
  b.on({ topics: ['objects'], draw: (ch) => seen.push(['tracker', c.now(), [...ch.sources].join()]) });
  for (let i = 0; i < 5; i++) s.say(['wallet', 'objects']);
  s.say(['objects'], 'server');
  c.run(100);
  assert.deepEqual(seen.map((x) => x[0]), ['coins', 'tracker']);
  assert.equal(seen[0][2], true);
  assert.equal(seen[1][2], 'local,server', 'the union of what happened');
});

test('while a finger is down only coins and XP draw, about eight times a second; the lift draws the rest once', () => {
  const { c, s, b } = make();
  let coins = 0; let rest = 0;
  b.on({ topics: ['wallet'], priority: 0, draw: () => { coins++; } });
  b.on({ topics: ['objects'], draw: () => { rest++; } });
  b.hold(true);
  for (let i = 0; i < 60; i++) { s.say(['wallet', 'objects']); c.run(16); }
  assert.ok(coins >= 7 && coins <= 10, `${coins} coin draws in 60 frames of a stroke`);
  assert.equal(rest, 0);
  b.hold(true, 'pointer');
  b.hold(false);
  c.run(100);
  assert.equal(rest, 0, 'the other key still holds');
  b.hold(false, 'pointer');
  c.run(40);
  assert.equal(rest, 1);
  const at = coins;
  for (let i = 0; i < 10; i++) { s.say(['wallet']); c.run(16); }
  assert.ok(coins - at >= 9, 'without a finger every frame of change is drawn');
});

test('at most 4 beats a second; `every` thins one draw further (the tracker: 2 a second)', () => {
  const { c, s, b } = make();
  let four = 0; let two = 0;
  b.on({ topics: ['objects'], draw: () => { four++; } });
  b.on({ topics: ['objects'], every: 500, draw: () => { two++; } });
  for (let t = 0; t < 3000; t += 16) { s.say(['objects'], 'server'); c.run(16); }
  assert.ok(four >= 9 && four <= 13, `${four} beats in 3 s`);
  assert.ok(two >= 5 && two <= 7, `${two} rankings in 3 s`);
});

test('work is cut into slices; a generator gives the frame back at a yield; a finger between slices stops it', () => {
  const { c, s, b } = make();
  const at = [];
  for (let k = 1; k <= 3; k++) b.on({ topics: ['objects'], priority: k, draw: () => { at.push(Math.floor(c.now() / 16)); c.cost(5); } });
  const parts = [];
  b.on({ topics: ['objects'], priority: 4, draw: function* () { parts.push(1); c.cost(7); yield; parts.push(2); c.cost(7); yield; parts.push(3); } });
  s.say(['objects']);
  c.run(300);
  assert.equal(new Set(at).size, 2, 'two draws of 5 ms fill a 6 ms slice, the third takes the next frame');
  assert.deepEqual(parts, [1, 2, 3]);
  parts.length = 0;
  s.say(['objects']);
  while (parts.length < 1) c.run(1);
  b.hold(true);
  c.run(500);
  const n = parts.length;
  assert.ok(n < 3, 'the finger stopped it');
  b.hold(false);
  c.run(300);
  assert.deepEqual(parts.slice(n), [1, 2, 3], 'the lift draws it again from the start');
});

test('a welcome draws what the player reads at once; one broken draw never stops the others', () => {
  const { c, s, b } = make();
  const seen = [];
  const err = console.error; const said = []; console.error = (...a) => said.push(a);
  try {
    b.on({ topics: ['xp'], priority: 1, draw: (ch) => { seen.push(ch.welcome); throw new Error('x'); } });
    b.on({ topics: ['xp'], priority: 2, draw: () => { seen.push('later'); } });
    s.say(['*'], 'welcome');
    assert.deepEqual(seen, [true]);
    c.run(100);
    assert.deepEqual(seen, [true, 'later']);
  } finally { console.error = err; }
  assert.equal(said.length, 1);
});

test('flush draws everything now, off() stops, soon() asks without a change; no frames (node): at once', () => {
  const { c, s, b } = make();
  let n = 0;
  const off = b.on({ topics: ['objects'], draw: () => { n++; } });
  b.hold(true); s.say(['objects']); b.flush();
  assert.equal(n, 1);
  b.hold(false); c.run(300); assert.equal(n, 1, 'nothing left');
  off.soon(); c.run(300); assert.equal(n, 2);
  off(); s.say(['objects']); c.run(600); assert.equal(n, 2);
  const plain = createBeat({ raf: null }); const st = store(); let k = 0;
  plain.on({ store: st, topics: ['objects'], draw: () => { k++; } });
  st.say(['objects']);
  assert.equal(k, 1);
});

test('a finger on the farm holds; a lost lift, a blur and a second finger are all safe', () => {
  const ls = {}; const canvas = {}; let t = 0; let tick = null;
  const win = { addEventListener: (n, fn) => { (ls[n] ??= []).push(fn); }, document: { addEventListener() {} } };
  const b = createBeat({ raf: () => 0, now: () => t, timers: { setTimeout: () => 0, clearTimeout() {}, setInterval: (fn) => { tick = fn; return 7; }, clearInterval() { tick = null; } } });
  b.watch(canvas, win);
  const ev = (n, o) => ls[n].forEach((f) => f(o));
  ev('pointerdown', { pointerId: 1, isPrimary: true, target: {} });
  assert.equal(b.held, false, 'a finger on a panel');
  ev('pointerdown', { pointerId: 2, isPrimary: true, target: canvas });
  ev('pointerdown', { pointerId: 3, isPrimary: false, target: canvas });
  ev('pointerup', { pointerId: 2 });
  assert.equal(b.held, true, 'the second finger is still there');
  ev('pointercancel', { pointerId: 3 });
  assert.equal(b.held, false);
  ev('pointerdown', { pointerId: 4, isPrimary: true, target: canvas });
  ev('blur', {});
  assert.equal(b.held, false);
  ev('pointerdown', { pointerId: 5, isPrimary: true, target: canvas });
  t = BEAT.stuckMs + 1500; tick();
  assert.equal(b.held, false, 'a finger that said nothing for 6 s');
  ev('pointerdown', { pointerId: 6, isPrimary: true, target: canvas });
  ev('pointermove', { pointerId: 6, pointerType: 'mouse', buttons: 0 });
  assert.equal(b.held, false, 'a mouse that let go outside the window');
});
