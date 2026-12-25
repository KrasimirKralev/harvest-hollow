// Version 2, world lane: winter light, the look ladder inside High, the grass map, snowfall (pure parts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { skyAt, CYCLE, SKY_KEYS, shadowIntensity, shadowSpread } from '../public/js/render/daynight.js';
import { createLookLadder, createPace, LADDERS, LOOK_RULES } from '../public/js/render/look-ladder.js';
import { createHash } from 'node:crypto';
import { makeDetailTexture, makeNoiseTexture, heightAt } from '../public/js/render/ground.js';
import { composeGrass } from '../public/js/render/grass.js';
import { flakeCount, SNOWFALL } from '../public/js/render/snowfall.js';
import { PROFILES, LOOP, startLoop, WANT } from '../public/js/render/renderer.js';

const MIN = 60_000;
const lum = (s) => (s.sunI * 0.6 + s.hemiI) * s.exposure;
const NOON = 13 * MIN; const NIGHT = 37 * MIN; const DUSK = 32.4 * MIN; const GOLD = 30 * MIN;

test('winter light: the green seasons are untouched by the option, and winter is continuous over the whole cycle', () => {
  for (let t = 0; t < CYCLE.total; t += 30_000) assert.deepEqual(skyAt(t, { winter: 0 }), skyAt(t));
  let prev = skyAt(0, { winter: 1 });
  for (let t = 2000; t <= CYCLE.total; t += 2000) {
    const s = skyAt(t, { winter: 1 });
    for (const k of ['sunI', 'hemiI', 'exposure']) assert.ok(Math.abs(s[k] - prev[k]) < 0.09, `${k} jumps at ${t / MIN} min: ${prev[k]} -> ${s[k]}`);
    for (const k of ['sunColor', 'hemiSky', 'hemiGround']) s[k].forEach((v, i) => assert.ok(Math.abs(v - prev[k][i]) < 0.05, `${k} jumps at ${t / MIN} min`));
    prev = s;
  }
});

test('winter light: a clean sun and a blue fill by day, a snow bounce, a warm evening, a deep blue night that is not dark', () => {
  const noon = skyAt(NOON, { winter: 1 });
  assert.ok(noon.sunColor[2] > skyAt(NOON).sunColor[2] + 0.05, 'the sun is whiter than over green lawns');
  assert.ok(noon.hemiSky[2] > noon.hemiSky[0] * 1.8, 'the fill (the shadows on the snow) is blue');
  assert.ok(noon.hemiGround[2] > noon.hemiGround[0], 'snow bounces blue-white, not soil brown');
  const gold = skyAt(GOLD, { winter: 1 }); const dusk = skyAt(DUSK, { winter: 1 });
  for (const s of [gold, dusk]) assert.ok(s.sunColor[0] > s.sunColor[2] * 1.4, 'the evening sun stays warm');
  const night = skyAt(NIGHT, { winter: 1 });
  assert.ok(night.hemiSky[2] > night.hemiSky[0] * 2, 'a blue night');
  assert.ok(lum(night) >= 0.5 * lum(noon), 'never dark');
  // the green seasons' night (R9): bluer than before, still at least 60 % of noon by the shared measure
  assert.ok(lum(skyAt(NIGHT)) >= 0.6 * lum(skyAt(NOON)));
  // (phase 2: the day's shadows let more light in, on snow 0.9 -> 0.68, on grass 0.8 -> 0.64; the night's stay)
  assert.ok(Math.abs(shadowIntensity(0.8, 1, 0) - 0.68) < 1e-9 && Math.abs(shadowIntensity(0.8, 0, 0) - 0.64) < 1e-9);
  for (const winter of [0, 1]) assert.ok(Math.abs(shadowIntensity(0.8, winter, 1) - 0.8) < 1e-9);
  assert.ok(noon.sunDir[1] > skyAt(NOON).sunDir[1] + 0.05, 'the winter noon sun stands higher: short shadows');
  assert.ok(shadowSpread(1, 0) > 1.4 && shadowSpread(0, 0) > 1.3 && shadowSpread(0, 1) === 1, 'soft by day');
  assert.ok(shadowIntensity(0.8, 1, 0, dusk.sunDir[1]) < 0.75, 'the long evening shadows on snow are soft');
  assert.ok(SKY_KEYS.night.hemiI < 1.62);
});

test('snowfall is bright: the frame stays about as bright as a clear winter noon; rain still dims', () => {
  const clear = skyAt(NOON, { winter: 1 }); const snow = skyAt(NOON, { winter: 1, weather: { rain: 1, cloud: 1 } });
  // (phase 2: 0.95 -> 0.85. Ground lifted to pure white hid every flake; the drawn frame measures as bright as a clear noon)
  assert.ok(lum(snow) >= 0.85 * lum(clear) && lum(snow) <= 1.3 * lum(clear), `${lum(snow)} vs ${lum(clear)}`);
  assert.ok(lum(skyAt(NOON, { weather: { rain: 1, cloud: 1 } })) < lum(skyAt(NOON)));
  assert.equal(flakeCount(1, 1, 1, 'still'), 0, 'Still: no falling snow');
  assert.equal(flakeCount(0), 0);
  assert.equal(flakeCount(1), SNOWFALL.max);
  assert.ok(flakeCount(1, 0.2) < flakeCount(1, 1) && flakeCount(1, 1, 1, 'reduced') < flakeCount(1) / 2 && flakeCount(1, 1, 0.3) < flakeCount(1) / 3);
  assert.ok(SNOWFALL.nearPx <= 11 && SNOWFALL.nearShare <= 0.1, 'no big discs in front of the farm: the few near flakes stay small');
  assert.ok(SNOWFALL.farPx >= 2.5, 'no flake under a pixel and a half of a 1.5 look: they flickered and nobody saw them');
});

// ---------------------------------------------------------------------------------------------------
/** Play `s` seconds: interval ms from f(step, i); the farm rests every `restEvery` s. Returns the steps applied. */
function play(ladder, s, f, { restEvery = 1.5, gpu = () => NaN, cpu = () => 3 } = {}) {
  const out = [];
  let t = 0; let i = 0; let since = 0;
  while (t < s) {
    const ms = f(ladder.step, i++);
    ladder.frame({ ms, cpu: cpu(ladder.step), gpu: gpu(ladder.step) });
    ladder.settled();
    t += ms / 1000; since += ms / 1000;
    const rest = since >= restEvery;
    if (rest) since = 0;
    const n = ladder.take({ rest });
    if (n !== null) out.push([+t.toFixed(1), n]);
  }
  return out;
}
const steady = () => 16.7;

test('look ladder: the first look is the profile\'s own (1.5 pixels, 1024 shadows); pixels go first, then shadows, then grass', () => {
  const { boot, steps } = LADDERS.phone;
  assert.deepEqual(steps[boot], { grass: true }, 'the boot look adds nothing to PROFILES.phone.high but the grass');
  assert.equal(PROFILES.phone.high.pixelRatio, 1.5);
  const full = (i) => ({ pixelRatio: 1.5, shadowMap: 1024, ...steps[i] });
  assert.deepEqual([3, 2, 1, 0].map((i) => [full(i).pixelRatio, full(i).shadowMap, full(i).grass]), [[2, 2048, true], [1.5, 2048, true], [1.5, 1024, true], [1.5, 1024, false]]);
});

test('look ladder: steady play climbs one step at a time to the top, from pacing alone, only at rest', () => {
  const l = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(l, 2.5, steady), [], 'no verdict in the first seconds');
  const ups = play(l, 20, steady);
  assert.deepEqual(ups.map((x) => x[1]), [2, 3]);
  assert.ok(ups[1][0] < 15, 'at the top within a quarter of a minute of play');
  const m = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(m, 30, steady, { restEvery: 1e9 }), [], 'never under a moving finger');
  const n = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(n, 20, (s, i) => (i % 2 ? 11.1 : 22.2)).map((x) => x[1]), [2, 3], 'a 90 Hz screen');
});

test('look ladder: a phone that cannot hold 2.0 pixels tries once, gives it back and never flaps', () => {
  const saved = [];
  const l = createLookLadder({ kind: 'phone', save: (m) => saved.push(m), now: () => 1000 });
  const slowAt3 = (s, i) => (s === 3 ? (i % 2 ? 33.3 : 16.7) : 16.7);
  const moves = play(l, 300, slowAt3);
  assert.deepEqual(moves.map((x) => x[1]), [2, 3, 2]);
  assert.deepEqual(saved.at(-1), { up: 0, upN: 0, fail: 3, failN: 1, at: 1000 });
  // the next session may try once more; two sessions that failed keep it from trying
  const l2 = createLookLadder({ kind: 'phone', memory: saved.at(-1), save: (m) => saved.push(m), now: () => 2000 });
  assert.deepEqual(play(l2, 120, slowAt3).map((x) => x[1]), [2, 3, 2]);
  assert.equal(saved.at(-1).failN, 2);
  const l3 = createLookLadder({ kind: 'phone', memory: saved.at(-1) });
  assert.deepEqual(play(l3, 120, slowAt3).map((x) => x[1]), [2]);
});

test('look ladder: any machine, many random ones: each step changes direction at most once', () => {
  let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 60; k++) {
    const cost = [6, 8, 11, 17].map((v) => v * (0.4 + rnd() * 2.6)); const hitch = rnd() * 0.12; const jitter = rnd() * 6;
    const timer = rnd() < 0.5;
    const l = createLookLadder({ kind: 'phone' });
    const moves = play(l, 240, (s) => (rnd() < hitch ? 50 : Math.max(16.7, Math.ceil((cost[s] + rnd() * jitter) / 16.7) * 16.7)), { gpu: (s) => (timer ? cost[s] : NaN) });
    let turns = 0;
    for (let i = 1; i < moves.length; i++) if (Math.sign(moves[i][1] - moves[i - 1][1]) !== Math.sign(moves[i - 1][1] - (i > 1 ? moves[i - 2][1] : 1))) turns++;
    assert.ok(turns <= 1 && moves.length <= 6, `machine ${k}: ${JSON.stringify(moves)}`);
  }
});

test('look ladder: a 30 Hz display, slow scripts and lone hitches are no evidence', () => {
  const lpm = createLookLadder({ kind: 'phone' });
  for (let i = 0; i < 20; i++) lpm.raf(33.3);
  assert.deepEqual(play(lpm, 60, () => 33.3), [], 'Low Power Mode: neither up nor down');
  const js = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(js, 60, () => 33.3, { cpu: () => 25 }), [], 'fewer pixels do not help slow scripts');
  const stall = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(stall, 60, (s) => (s === 3 ? 33.3 : 16.7), { cpu: (s) => (s === 3 ? 28 : 4) }).map((x) => x[1]), [2, 3, 2], 'a wait for the GPU inside our calls right after a step up is the step\'s fault');
  const gpuFine = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(gpuFine, 60, () => 33.3, { gpu: () => 5 }), [], 'the timer says the GPU waited');
  const hitch = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(hitch, 40, (s, i) => (i % 90 === 0 ? 70 : 16.7)).map((x) => x[1]), [2, 3], 'a hitch every second and a half');
  const heavy = createLookLadder({ kind: 'phone' });
  assert.deepEqual(play(heavy, 60, steady, { gpu: () => 9 }), [], 'steady, but no room for more pixels');
});

test('look ladder: gives everything back in order on a phone that is too slow, then the tier may act; a proven phone starts sharp', () => {
  const l = createLookLadder({ kind: 'phone', memory: { up: 3, upN: 2, fail: 0, failN: 0, at: 0 } });
  assert.equal(l.step, 3, 'two sessions held the top look: it is the first look');
  assert.deepEqual(play(l, 60, () => 33.3).map((x) => x[1]), [2, 1, 0]);
  assert.equal(l.spent, true);
  const mid = createLookLadder({ kind: 'phone', memory: { up: 3, upN: 2, fail: 0, failN: 0, at: 0 } });
  play(mid, 3.2, steady);
  const forced = play(mid, 40, () => 33.3, { restEvery: 1e9 });
  assert.deepEqual(forced.map((x) => x[1]), [2], 'under a finger that never rests only the pixels give way');
  assert.ok(forced[0][0] >= LOOK_RULES.forceS - 0.5);
  assert.deepEqual(play(mid, 20, () => 33.3).map((x) => x[1]), [1, 0], 'the shadow map and the grass wait for the rest');
  const saved = [];
  const p = createLookLadder({ kind: 'phone', save: (m) => saved.push(m), now: () => 5 });
  play(p, 60, steady);
  assert.deepEqual(saved, [{ up: 3, upN: 1, fail: 0, failN: 0, at: 5 }], 'a proven step is noted once a session');
  assert.equal(createLookLadder({ kind: 'phone', forced: 99 }).step, 3);
  assert.deepEqual(play(createLookLadder({ kind: 'phone', forced: 1 }), 60, steady), [], 'a pinned look never moves');
});

test('grass: none on beds, roads or anything with a floor, thin beside them, none off level ground; walls and fences are marked', () => {
  const GM = 32; const gm = new Uint8Array(GM * GM * 4);
  for (let i = 0; i < GM * GM; i++) gm[i * 4 + 2] = 255;                     // all owned
  for (let j = 0; j < GM; j++) gm[(j * GM + 20) * 4 + 1] = 255;              // a road down column 20
  const plot = (i, j) => i >= 4 && i < 12 && j >= 4 && j < 12;
  const out = composeGrass(new Uint8Array(GM * GM * 2), { gm, GM, blocked: plot, flat: (i, j) => j < 28, rim: (i) => (i === 1 ? 1 : 0) });
  const d = (i, j) => out[(j * GM + i) * 2];
  for (let j = 3; j < 13; j++) for (let i = 3; i < 13; i++) if (plot(i, j)) assert.equal(d(i, j), 0);
  assert.equal(d(3, 8), 0, 'half a metre beside a bed stays bare: no blade leans over it');
  assert.equal(d(20, 6), 0); assert.equal(d(19, 6), 0); assert.equal(d(21, 6), 0);
  assert.equal(d(16, 16), 255);
  assert.equal(d(16, 29), 0, 'not on a slope or water');
  assert.equal(out[(16 * GM + 1) * 2 + 1], 255); assert.equal(out[(16 * GM + 16) * 2 + 1], 0);
});

test('rest rate: cheap frames keep the farm at 60 and 30 while someone plays, in even steps down to the old rates; dear ones never', () => {
  const p = createPace();
  for (let i = 0; i < 100; i++) p.feed({ gpu: 3, cpu: 2 });
  const at = (s, o = {}) => { const r = p.rates({ sinceInput: s * 1000, ...o }); return [r.interactive, r.ambient, r.calm]; };
  assert.deepEqual([3, 15, 25, 31].map((s) => at(s)), [[60, 60, 30], [60, 30, 20], [60, 20, 15], [60, LOOP.restFps, LOOP.calmFps]]);
  for (const s of [3, 15, 25]) for (const f of at(s)) assert.equal(60 % f, 0, 'a 60 Hz display shows it evenly');
  assert.deepEqual(at(3, { eco: true }), [60, 20, 12], 'Eco keeps the old rates');
  assert.equal(at(3, { display: 8.3 })[0], 120); assert.equal(at(3, { display: 11.1 })[0], 90); assert.equal(at(3, { display: 16.7 })[0], 60);
  for (let i = 0; i < 200; i++) p.feed({ gpu: 4.8, cpu: 2 });
  assert.equal(p.stats().level, 2, 'near the line it stays');
  for (let i = 0; i < 200; i++) p.feed({ gpu: 6.5, cpu: 6 });
  assert.deepEqual([3, 15, 25, 31].map((s) => at(s)), [[60, 30, 20], [60, 30, 20], [60, 20, 15], [60, 20, 12]], 'a frame that fits with room: the middle rates');
  for (let i = 0; i < 200; i++) p.feed({ gpu: 13, cpu: 2 });
  assert.deepEqual(at(3), [60, 20, 12]);
  const q = createPace();
  for (let i = 0; i < 100; i++) q.feed({ cpu: 2 });
  const r = (o) => { const x = q.rates({ sinceInput: 3000, ...o }); return [x.interactive, x.ambient, x.calm]; };
  assert.deepEqual(r({}), [60, 20, 12], 'no timer and nothing proved: the old rates');
  assert.deepEqual(r({ proved: true }), [60, 30, 20], 'an iPhone that holds the top look: the middle rates');
  assert.equal(r({ proved: true, display: 8.3 })[0], 60, 'and never 120 without a measured cost');
});

test('frame loop: it reports the display\'s own rate, and draws every frame of a 90 Hz screen when asked to', () => {
  let loop = null; let now = 1000; const real = performance.now; performance.now = () => now;
  try {
    let fps = 60; const raf = []; let drawn = 0;
    const stop = startLoop({ renderer: { setAnimationLoop: (f) => { loop = f; } }, want: () => WANT.INTERACTIVE, frame: () => { drawn++; }, isDirty: () => true, clearDirty() {},
      interactiveFps: () => fps, blurred: () => false, onRaf: (ms) => raf.push(ms) });
    const run = (n, ms) => { drawn = 0; for (let i = 0; i < n; i++) { now += ms; stop.kick && i === 0 && stop.kick(); loop(now); } return drawn; };
    run(90, 1000 / 90);
    assert.ok(raf.length > 20 && Math.abs(raf[10] - 1000 / 90) < 0.01, 'the display is a 90 Hz one');
    fps = 90;
    assert.ok(run(90, 1000 / 90) >= 88, 'and at 90 every one of its frames is drawn');
    stop();
  } finally { performance.now = real; }
});

test('ground textures: the faster generators paint the same bytes as version 1 (the ground, the puddles and the drifts read them)', () => {
  const print = (t) => createHash('sha256').update(t.image.data).digest('hex').slice(0, 12);
  assert.equal(print(makeDetailTexture()), '09ffe7c86fe7');
  assert.equal(print(makeNoiseTexture()), 'cf2b38daa976');
  const h = new Float64Array(200 * 200); let k = 0;
  for (let z = -60; z < 340; z += 2) for (let x = -120; x < 280; x += 2) h[k++] = heightAt(x + 0.3, z + 0.7) + 0;
  assert.equal(createHash('sha256').update(new Uint8Array(h.buffer)).digest('hex').slice(0, 12), 'd124b47446b2', 'the land itself');
});
