// Version 2, QA round 3, the world: the farm that nobody touches (T3-7), and a canvas that is never seen empty.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FALL, LOOP, WANT, applyTier, fallShown, startLoop } from '../public/js/render/renderer.js';
import { createSnowfall } from '../public/js/render/snowfall.js';

/** A 60 Hz display with its own clock: run(ms) hands the loop its frames; the page's timers stand still. */
function display(want, opts = {}) {
  const real = performance.now;
  let now = 1000; let loop = null; const drawn = [];
  performance.now = () => now;
  const stop = startLoop({ renderer: { setAnimationLoop: (f) => { loop = f; } }, want, frame: (dt, t) => drawn.push(t), isDirty: () => false, clearDirty() {},
    ambientFps: () => 20, calmFps: () => 12, idleMs: LOOP.idleMs, napMs: 0, blurred: () => false, ...opts });
  return { stop, drawn, now: () => now, run(ms) { for (const end = now + ms; now < end;) { now += 1000 / 60; loop?.(now); } }, done() { stop(); performance.now = real; } };
}

test('T3-7: no rain, no snow and no moving world clock in any frame of the slow idle rate', () => {
  let shown = 1; const seen = [];
  const d = display((dt, t, idleMs) => { shown = fallShown(shown, idleMs, dt); seen.push([t, shown]); return WANT.AMBIENT; });
  try {
    d.stop.kick(); d.run(60_000);
    const slow = seen.filter(([t], i) => i && t - seen[i - 1][0] > 200);
    assert.ok(slow.length > 20, 'the farm does rest at two frames a second');
    assert.ok(slow.every(([, k]) => k === 0), 'and nothing falls in those frames');
    assert.ok(seen.filter(([t]) => t < 1000 + 24_000).every(([, k]) => k === 1), 'it falls in full for the time before');
    const out = seen.filter(([, k]) => k > 0 && k < 1).map(([, k]) => k);
    assert.ok(out.length >= 30 && out.every((k, i) => !i || k < out[i - 1]), 'and thins out over many frames, never in one');
    // the first touch brings it back within a second, not at once
    const at = d.now(); d.stop.kick(); d.run(1500);
    const back = seen.filter(([t]) => t > at);
    assert.ok(back[0][1] < 0.5, 'no pop'); assert.equal(back.find(([t]) => t > at + 1000)[1], 1);
  } finally { d.done(); }
  assert.ok(FALL.goneMs < LOOP.idleMs);
});

test('T3-7: a finger or a key on a sheet keeps the farm awake, and asks for no faster frames', () => {
  const d = display(() => WANT.AMBIENT);
  try {
    d.stop.kick(); d.run(4000);
    const from = d.drawn.length;
    for (let i = 0; i < 40; i++) { d.stop.seen(); d.run(1000); }              // forty seconds in the Market
    const n = d.drawn.length - from;
    assert.ok(n > 40 * 10 && n <= 40 * 13, `the calm rate all the way: ${n} frames in 40 s`);
    d.run(33_000); const idle = d.drawn.length; d.run(4000);
    assert.ok(d.drawn.length - idle <= 9, 'left alone it rests as before');
  } finally { d.done(); }
});

test('T3-7: a phone taken up again after a minute is no idle farm', () => {
  const d = display(() => WANT.AMBIENT);
  try {
    d.stop.kick(); d.run(5000); d.stop.pause('hidden'); d.run(60_000);
    d.stop.resume('hidden'); const from = d.drawn.length; d.run(5000);
    assert.ok(d.drawn.length - from > 50, 'the calm rate, not two frames a second');
  } finally { d.done(); }
});

test('T3-7: the fade is the flakes\' own, and at 0 they are not drawn', () => {
  const layer = { kids: [], add(m) { this.kids.push(m); } };
  const snow = createSnowfall({ layer, uTime: { value: 0 } });
  snow.set(1, { show: 1 }); const [mesh] = layer.kids; const all = snow.count;
  assert.ok(all > 1000 && mesh.visible);
  snow.set(1, { show: 0.4 });
  assert.equal(snow.count, all, 'as many flakes, only fainter: none of them pops'); assert.equal(mesh.material.uniforms.uShow.value, 0.4);
  assert.match(mesh.material.vertexShader, /vA = uShow \*/);
  snow.set(1, { show: 0 }); assert.equal(mesh.visible, false);
  snow.set(1, { show: 0.1 }); assert.equal(mesh.visible, true);
});

test('a new canvas size clears it: only the frame that draws it, the boot and the photo may set one', () => {
  const calls = []; const sun = { shadow: { mapSize: { x: 0, set() {} }, map: null } };
  const renderer = { shadowMap: {}, setPixelRatio: (v) => calls.push(v) };
  const had = Object.hasOwn(globalThis, 'window'); const win = globalThis.window;
  globalThis.window = { devicePixelRatio: 3 };
  try {
    applyTier(renderer, sun, 'medium', 'phone', null, false); assert.deepEqual(calls, [], 'a new tier leaves the size to the next frame');
    applyTier(renderer, sun, 'medium', 'phone'); assert.equal(calls.length, 1);
  } finally { if (had) globalThis.window = win; else delete globalThis.window; }
  const src = readFileSync(new URL('../public/js/render/index.js', import.meta.url), 'utf8');
  const photo = src.slice(src.indexOf('async capture()'), src.indexOf('  partner: {'));
  assert.doesNotMatch(photo, /await/, 'the photo gives the farm its size back before the file is packed');
  assert.match(photo, /toBlob[\s\S]*setPixelRatio\(pr\);[\s\S]*setSize\(w, h, false\);\s*draw\(\);/);
  const later = src.slice(src.indexOf('const later = '), src.indexOf('R.resize = resize;'));
  assert.match(later, /sizeDue = true; dirty = true; R\.loop\.kick\(\)/);
});
