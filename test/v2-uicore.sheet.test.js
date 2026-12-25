// v2 S3 (ui/spring.js): a spring starts at the hand's place and speed, never blows up on a slow phone, and bends to a new end.
import { test } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { spring } from '../public/js/ui/spring.js';

/** Frames of `dt` ms, run by hand. */
function frames() {
  let next = null; let t = 0;
  return { raf: (fn) => { next = fn; return 1; }, caf: () => { next = null; }, run(n, dt = 16) { for (let i = 0; i < n && next; i++) { const f = next; next = null; t += dt; f(t); } }, get idle() { return next === null; } };
}

test('a spring lands exactly on its end, within half a second, and says so once', () => {
  const f = frames(); const xs = []; let rests = 0;
  spring({ from: 500, to: 0, velocity: 800, ...f, onFrame: (x) => xs.push(x), onRest: () => { rests++; } });
  f.run(60);
  assert.equal(xs.at(-1), 0);
  assert.equal(rests, 1);
  assert.ok(f.idle);
  assert.ok(xs[0] > 440 && xs[0] < 520, 'the first frame is near the finger');
  const settled = xs.findIndex((x, i) => xs.slice(i).every((y) => Math.abs(y) < 5));
  assert.ok(settled * 16 < 420, `within 5 px after ${settled * 16} ms`);
  assert.ok(Math.min(...xs) > -12, 'no visible bounce past the end');
});

test('frames of 60 to 300 ms (a phone that builds a list) never blow it up', () => {
  for (const dt of [60, 120, 300]) {
    const f = frames(); const xs = [];
    spring({ from: 700, to: 0, velocity: 3000, ...f, onFrame: (x) => xs.push(x) });
    f.run(80, dt);
    assert.equal(xs.at(-1), 0, `${dt} ms`);
    assert.ok(Math.max(...xs) < 900, `${dt} ms: ${Math.max(...xs)}`);
  }
});

test('set() bends a running spring without a jump and wakes a resting one; stop() ends it; no frames: at once', () => {
  const f = frames(); const xs = [];
  const s = spring({ from: 0, to: 100, ...f, onFrame: (x) => xs.push(x) });
  f.run(5); const before = xs.at(-1);
  s.set(0); f.run(1);
  assert.ok(Math.abs(xs.at(-1) - before) < 40, 'no jump');
  f.run(60); assert.equal(xs.at(-1), 0);
  s.set(50); f.run(60); assert.equal(xs.at(-1), 50);
  s.set(0); s.stop(); const n = xs.length; f.run(10); assert.equal(xs.length, n);
  let end = null; spring({ from: 5, to: 9, raf: null, onFrame: (x) => { end = x; } });
  assert.equal(end, 9);
});

test('two-step open: whoever builds the content (the open, a tab pressed on the bare shell) lets the taps count again', () => {
  const src = fs.readFileSync(new URL('../public/js/ui/index.js', import.meta.url), 'utf8');
  const mount = src.slice(src.indexOf('function mountPanel(e)'), src.indexOf('/** The backdrop comes with the first modal panel'));
  assert.match(mount, /if \(e\.shownTs === Infinity\) afterPaint\(\(\) => \{ if \(e\.shownTs === Infinity\) e\.shownTs = performance\.now\(\); \}\);/);
  assert.match(src, /const blind = \(e, ev, ts\) => Boolean\(e && ev\.detail >= 1 && ts < \(e\.shownTs \?\? 0\)/);
  assert.match(src, /takeMoves\(openStack\.length > 0\);/, 'the page takes its touch moves while a panel is up: the next tap is never lost to a fling');
});

test('a sheet on its way out is not styled anew: no inert, no pointer-events; its presses go to the button under it', () => {
  const src = fs.readFileSync(new URL('../public/js/ui/index.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\.inert = /, 'it cost the closing frame 31 ms on the Market, 98 ms on the Barn (CPU x4)');
  assert.match(src, /if \(out && !twin && ev\.detail >= 1\) under\(out, ev\.clientX, ev\.clientY\)\?\.click\(\);/);
  assert.match(src, /setTimeout\(go, 250\);\s+requestAnimationFrame\(\(\) => setTimeout\(go, 0\)\);/, 'a content never waits for a frame that does not come');
});

test('a sheet that comes up does not wait for a graphics chip that lags: past waitMs its animation gets a start of its own', () => {
  const src = fs.readFileSync(new URL('../public/js/ui/sheet.js', import.meta.url), 'utf8');
  assert.match(src, /if \(anim === mine && mine\.pending && typeof t === 'number'\) mine\.startTime = t - SHEET\.headMs;/, 'software rendering: up after 0.2-0.5 s, 0.7-1.0 s without');
});
