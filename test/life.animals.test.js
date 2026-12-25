// Version 2 (life lane): glitch 7 (a full pen), glitch 8 (every animal froze where it stood at night) and S1.5 (pens
// nobody sees do not run), on the real view with the real manifest: no browser, no model files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { installFxDom } from './helpers/life-feel.js';

installFxDom();
globalThis.Image = class { addEventListener() {} };
const THREE = await import('three');
const { makeFarm, T0, ROOT } = await import('./helpers.js');
const { setManifest } = await import('../public/js/render/assets.js');
const { models } = await import('../public/js/render/models.js');
const { createAnimalsView } = await import('../public/js/render/animals-view.js');
setManifest(JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/models/manifest.json'), 'utf8')));
// an animal whose model is still on its way is neither drawn nor counted (v2 S5.5): no file comes here, so say they are in
models.isReady = () => true;

const PENS = [['pig', 'pig_pen', 8], ['cow', 'cow_barn', 9], ['sheep', 'pasture', 12], ['goat', 'goat_yard', 4], ['horse', 'stable', 2], ['chicken', 'coop', 6]];

function farm() {
  const st = makeFarm();
  st.farm.objects = {};
  PENS.forEach(([def, home, n], k) => {
    const h = `h${k}`;
    st.farm.objects[h] = { def: home, x: 20 + k * 8, z: 40, rot: 0, placedAt: T0 - 1e7 };
    for (let i = 0; i < n; i++) {
      st.farm.objects[`${def}${i}`] = { def, home: h, bornAt: T0 - 1e9, adultAt: T0 - 1e8, fedAt: T0 - 60_000, readyAt: T0 + 9e6 };
    }
  });
  return st;
}

/** `see(x, z)`: the screen point of a spot (metres); the default shows everything. */
function rig(see = () => ({ x: 300, y: 300, visible: true })) {
  const clock = { now: T0 };
  const layer = new THREE.Group();
  const view = createAnimalsView({ animals: layer }, null, see, { now: () => clock.now });
  const st = farm();
  view.setState(st);
  view.setFocus?.(40 * 2, 41 * 2, 40);
  const step = (sec, each = () => {}) => { for (let i = 0; i < sec * 30; i++) { clock.now += 1000 / 30; view.update(1 / 30); each(); } };
  return { view, clock, st, step, layer };
}
const spots = (view) => new Map(view.debug().map((d) => [d.id, view.positionOf(d.id)]));

test('nobody jumps: not by day, not at dusk, not at dawn, not after a meal', () => {
  const { view, st, clock, step } = rig();
  let last = null; let worst = [0];
  const watch = () => {
    const now = spots(view);
    if (last) for (const [id, p] of now) { const d = Math.hypot(p.x - last.get(id).x, p.z - last.get(id).z); if (d > worst[0]) worst = [d, id]; }
    last = now;
  };
  view.setNight(0); step(60, watch);
  view.setNight(1); step(25, watch);
  for (const id of ['pig0', 'cow1', 'sheep2']) st.farm.objects[id].fedAt = clock.now;       // a meal in the night
  view.sync(['pig0', 'cow1', 'sheep2'], new Set(['objects']), st);
  step(15, watch);
  view.setNight(0); step(30, watch);
  assert.ok(worst[0] < 0.07, `the longest step of one frame: ${worst[0].toFixed(2)} m (${worst[1]}); V1: 3 m by day, 4.4 m at dawn`);
});

test('at night they lie down, one after the other, and get up in the morning', () => {
  const { view, step } = rig();
  const lying = () => view.debug().filter((d) => d.lie === 1).length;
  const all = view.debug().length;
  view.setNight(0); step(20);
  assert.equal(lying(), 0);
  view.setNight(1); step(2);
  assert.ok(lying() < all, 'not all at the same moment');
  step(28);
  assert.equal(lying(), all, 'everybody lies');
  const a = spots(view); step(20); const b = spots(view);
  for (const [id, p] of a) assert.ok(Math.hypot(p.x - b.get(id).x, p.z - b.get(id).z) < 0.02, `${id} sleeps still`);
  view.setNight(0); step(12);
  assert.equal(lying(), 0, 'up again');
});

test('opening the farm at night shows them asleep at once, and so does "Still"', () => {
  for (const motion of ['full', 'still']) {
    const { view, step } = rig();
    view.setMotion(motion);
    view.setNight(1); step(0.1);
    const d = view.debug();
    assert.equal(d.filter((x) => x.lie === 1).length, d.length, motion);
  }
});

test('a pen nobody can see does not run: nothing drawn, its hungry still count, and it is right again when it shows (S1.5)', () => {
  let shown = true;
  let where = { x: -5000, y: 300, visible: false };
  const { view, clock, st, step, layer } = rig(() => (shown ? { x: 300, y: 300, visible: true } : where));
  for (let i = 0; i < 3; i++) st.farm.objects[`pig${i}`].readyAt = T0 - 1;                 // three truffles wait
  step(3);
  const needs = view.needs();
  assert.equal(needs, 3);
  const before = spots(view);
  shown = false;
  step(1);
  assert.equal(view.stats().pensOn, 0);
  assert.equal(view.stats().off, view.stats().animals);
  assert.equal(view.needs(), needs, 'what they need is still counted (the calm board, the badge)');
  assert.equal(view.update(1 / 30), 0, 'no frame is asked for');
  for (const [id, p] of spots(view)) assert.ok(Math.hypot(p.x - before.get(id).x, p.z - before.get(id).z) < 0.5 && p.x > 0, `${id} still has its place`);
  const shadows = layer.children.filter((m) => m.isInstancedMesh);
  assert.ok(shadows.every((m) => m.count === 0), 'no instance is drawn');
  where = { x: 300, y: 300, visible: false, behind: true };
  step(0.1);
  assert.equal(view.stats().pensOn, 0, 'a pen behind the camera is mirrored onto the screen: still out');
  clock.now += 3_600_000;
  view.setNight(1);
  shown = true;
  step(0.1);
  const d = view.debug();
  assert.deepEqual(d.filter((x) => x.lie !== 1), [], 'an hour later, by night: asleep, no walk to bed on the screen');
});

test('an animal whose model is still on its way is not drawn, and is right when it comes: asleep at night, at once (S5.5)', () => {
  models.isReady = () => false;
  try {
    const { view, step } = rig();
    view.setNight(1); step(1);
    assert.equal(view.debug().filter((d) => d.lie === 1).length, 0);
    models.isReady = () => true;
    step(0.1);
    const d = view.debug();
    assert.equal(d.filter((x) => x.lie === 1).length, d.length, 'nobody is seen lying down');
  } finally { models.isReady = () => true; }
});
