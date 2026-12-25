// v2, input lane, S10 on the farm: what a finger touches gives at once (public/js/render/press-feel.js), springs back
// when it lifts, and lets go when the touch becomes a pan, a stroke or a pinch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESS, pressUp, createPressFeel } from '../public/js/render/press-feel.js';

const run = (p, s, motion) => { const seen = []; for (let t = 0; t < s; t += 1 / 60) p.step(1 / 60, (id, k) => seen.push([id, k]), motion); return seen; };

test('press: down within 50 ms, held without work, back with a small overshoot, then forgotten', () => {
  const p = createPressFeel();
  p.press('a');
  assert.equal(p.step(1 / 60, () => {}), true);
  assert.ok(p.k('a') > 0.3, 'the very next frame shows it');
  run(p, PRESS.downS + 1 / 60);
  assert.equal(p.k('a'), 1);
  assert.equal(p.step(1 / 60, () => assert.fail('a held press redraws nothing')), false);
  p.press(null);
  const back = run(p, 0.5).map(([, k]) => k);
  assert.ok(Math.min(...back) < -0.02 && Math.min(...back) > -0.2, `overshoot ${Math.min(...back)}`);
  assert.equal(back.at(-1), 0, 'the last write puts it back exactly');
  assert.equal(p.size, 0);
});

test('press: a tap shorter than a frame still goes all the way down first', () => {
  const p = createPressFeel();
  p.press('a'); p.press(null);
  const ks = run(p, 0.5).map(([, k]) => k);
  assert.equal(Math.max(...ks), 1);
  assert.equal(ks.at(-1), 0);
});

test('press: a second thing lets the first go; still motion never moves anything', () => {
  const p = createPressFeel();
  p.press('a'); run(p, 0.1); p.press('b');
  const seen = run(p, 0.5);
  assert.equal(seen.filter(([id]) => id === 'a').at(-1)[1], 0);
  assert.equal(p.k('b'), 1);
  const s = createPressFeel();
  s.press('a'); s.press(null);
  assert.ok(run(s, 0.3, 'still').every(([, k]) => k === 0));
  assert.equal(s.size, 0);
  assert.equal(pressUp(0), 1);
  assert.equal(pressUp(1), 0);
  assert.ok([0.05, 0.1, 0.15, 0.2].every((t) => pressUp(t, false) >= 0), 'reduced motion: no overshoot');
});

test('controller: a finger down presses what it touches; the lift, a drag and a second finger let go', async () => {
  const { controllerRig, plotsSorted, PX } = await import('./helpers/ui-shell.js');
  const r = await controllerRig();
  const objs = r.store.state.farm.objects;
  const id = plotsSorted(r.store.state)[0];
  const at = { x: (objs[id].x + 0.5) * PX, y: (objs[id].z + 0.5) * PX };
  const seen = [];
  r.w.view.press = (p) => seen.push(p ? p.id : null);
  const touch = (type, p, pid = 5) => r.w.canvas.dispatch(type, { pointerType: 'touch', pointerId: pid, button: 0, clientX: p.x, clientY: p.y, timeStamp: performance.now() });
  const take = () => seen.splice(0);
  touch('pointerdown', at);
  assert.deepEqual(take(), [id], 'at the touch itself, before a frame');
  touch('pointerup', at);
  assert.equal(take().at(-1), null);
  touch('pointerdown', at); touch('pointermove', { x: at.x + 60, y: at.y });
  assert.deepEqual(take(), [id, null], 'a pan lets go');
  touch('pointerup', { x: at.x + 60, y: at.y }); take();
  touch('pointerdown', at); touch('pointerdown', { x: at.x + 90, y: at.y }, 6);
  assert.deepEqual(take(), [id, null], 'a pinch lets go');
  touch('pointercancel', at); touch('pointercancel', at, 6);
  r.c.setTool?.('hammer'); take();
  touch('pointerdown', at);
  assert.ok(!take().includes(id), 'the Hammer has its own signs');
  touch('pointerup', at);
});

test('press on a plot: whatever happens to it while it is held (planted, harvested, refused), the soil ends as it was', async () => {
  const THREE = await import('three');
  const { createObjectsView } = await import('../public/js/render/objects-view.js');
  const { models } = await import('../public/js/render/models.js');
  const { ready } = models;
  models.ready = () => new Promise(() => {});
  try {
    const NOW = Date.UTC(2026, 9, 13, 18);
    const plot = (crop) => ({ def: 'plot', x: 24, z: 30, rot: 0, placedAt: NOW, by: 'p1', cycle: 0, crop });
    const wheat = (ripe) => ({ def: 'wheat', plantedAt: NOW - 1e6, readyAt: ripe ? NOW - 1 : NOW + 6e5, by: 'p1', cycle: 0 });
    const farm = (crop) => ({ meta: { farmSeed: 1, tz: 'Europe/Sofia', createdAt: NOW }, farm: { expansions: ['home'], objects: { plot: plot(crop) } }, players: {} });
    for (const [name, from, to] of [['planted', null, wheat(false)], ['harvested', wheat(true), null], ['refused', wheat(false), 'shake']]) {
      const layers = Object.fromEntries(['ground', 'crops', 'objects', 'gridFx', 'fx'].map((n) => [n, new THREE.Group()]));
      const view = createObjectsView(layers, { now: () => NOW });
      const soil = view.batches.soil;
      const seen = [];
      const { add, setMatrix } = soil;
      soil.add = (k, m, c) => { seen.push(m.clone()); return add(k, m, c); };
      soil.setMatrix = (h, m) => { seen.push(m.clone()); return setMatrix(h, m); };
      let t = 1000;
      const run = (n) => { for (let i = 0; i < n; i++) { t += 1000 / 60; view.update(1 / 60, t); } };
      view.setState(farm(from)); run(60);
      const rest = seen.at(-1).toArray().map((v) => Math.round(v * 1e4));
      view.press('plot'); run(6);
      assert.notDeepEqual(seen.at(-1).toArray().map((v) => Math.round(v * 1e4)), rest, `${name}: it gives under the finger`);
      view.press(null); run(1);
      if (to === 'shake') view.shake('plot'); else view.setState(farm(to));
      run(90);
      assert.deepEqual(seen.at(-1).toArray().map((v) => Math.round(v * 1e4)), rest, `${name}: back at rest`);
    }
  } finally { models.ready = ready; }
});
