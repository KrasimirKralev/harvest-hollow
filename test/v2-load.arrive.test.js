// v2, load lane (slick.md S5.5, S5.6): what the boot's painting does not wait for arrives after it, one model per idle
// slice, nearest the farmer first; meanwhile it draws nothing (no tan box), then grows in. No DOM, no WebGL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { ROOT } from './helpers.js';
import { setFetcher, resetAssetCache, linkWait, pending } from '../public/js/render/assets.js';
import { models } from '../public/js/render/models.js';
import { createBatch, hidePlaceholders } from '../public/js/render/instancing.js';
import { createObjectsView, arriveScale, ARRIVE } from '../public/js/render/objects-view.js';
import * as T from '../public/js/render/turns.js';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let hold = Promise.resolve();              // model files wait for this; the manifest does not
setFetcher(async (url) => {
  const rel = decodeURIComponent(url.split('?')[0]).replace(/^.*\/assets\//, '');
  if (!/manifest\.json/.test(rel)) await hold;
  const buf = fs.readFileSync(path.join(ROOT, 'public', 'assets', rel));
  return { ok: true, status: 200, json: async () => JSON.parse(buf.toString('utf8')),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
});

test('S5.6: nothing is paced before the boot asks; then the first view goes at once and the rest one by one, in order', async () => {
  await T.turnFor('any.glb')();                                     // resolves: not paced
  const went = [];
  const ask = (f) => T.turnFor(f)().then(() => went.push(f));
  T.paceTurns(true);
  T.firstTurns(['house'], ['near', 'mid', 'far']);
  const early = [ask('other'), ask('far'), ask('mid'), ask('house'), ask('near')];
  await Promise.resolve();
  assert.deepEqual(went, ['house'], 'what the painting waits for never waits');
  assert.equal(T.turnsWaiting(), 4);
  T.lifted();
  early.push(ask('mine'));                                          // the player opened something: before the backlog
  await Promise.all(early);
  assert.deepEqual(went, ['house', 'mine', 'near', 'mid', 'far', 'other']);
  const last = [ask('x'), ask('y')];
  T.paceTurns(false);
  await Promise.all(last);
  assert.equal(T.turnsWaiting(), 0, 'whoever waits when the pacing ends goes at once');
});

test('S5.6: a file that waits when it turns out to be a first one goes at once', async () => {
  T.paceTurns(true);
  T.firstTurns([]);
  let went = false;
  const p = T.turnFor('barn')().then(() => { went = true; });
  T.firstTurns(['barn']);
  await p;
  assert.ok(went);
  T.paceTurns(false);
});

const boxOf = (batch, h) => { const b = new THREE.Box3(); batch.mesh.getBoundingBoxAt(batch.mesh.getGeometryIdAt(h), b); return b.getSize(new THREE.Vector3()).length(); };
test('S5.5: a model on its way draws nothing while the boxes are hidden, says so when it arrives, and is still counted', async () => {
  await models.init();
  let open; hold = new Promise((r) => { open = r; });
  hidePlaceholders(true);
  const batch = createBatch({ name: 't', material: new THREE.MeshBasicMaterial() });
  const swaps = [];
  batch.onSwap((key, info) => swaps.push([key, info.arrives]));
  const key = models.keys('building:barn')[0];
  const h = batch.add(key, new THREE.Matrix4().makeTranslation(4, 0, 6));
  assert.equal(boxOf(batch, h), 0, 'nothing to see');
  assert.equal(batch.placeholderAt(h), true, 'the curtain, the tools and QA still count it');
  assert.deepEqual(batch.missingWhere((x, z) => x === 4 && z === 6), [key]);
  assert.deepEqual(batch.missingWhere((x) => x > 5), []);
  open();
  await models.ready([key]);
  await sleep(20);
  assert.deepEqual(swaps, [[key, true]]);
  assert.ok(boxOf(batch, h) > 1, 'the barn');
  assert.deepEqual(batch.missingWhere(() => true), []);
  hidePlaceholders(false);
});

test('S5.5: on a slow link the boxes come up, and what arrives later does not grow in from nothing', async () => {
  let open; hold = new Promise((r) => { open = r; });
  hidePlaceholders(true);
  const batch = createBatch({ name: 't2', material: new THREE.MeshBasicMaterial() });
  const swaps = [];
  batch.onSwap((key, info) => swaps.push([key, info.arrives]));
  const key = models.keys('building:farmhouse')[0];
  const h = batch.add(key, new THREE.Matrix4());
  assert.equal(boxOf(batch, h), 0);
  hidePlaceholders(false);
  assert.ok(boxOf(batch, h) > 1, 'its box');
  open();
  await models.ready([key]);
  await sleep(20);
  assert.deepEqual(swaps, [[key, false]]);
});

test('R-2: the boxes are for a slow link; a file that is here and waits for a slow processor is not the link\'s delay', async () => {
  let open; hold = new Promise((r) => { open = r; });
  T.paceTurns(true);
  T.firstTurns([]);
  assert.equal(linkWait(), 0, 'nothing asked for');
  const key = models.keys('building:bakery')[0];
  const came = models.ready([key]);
  await sleep(30);
  assert.ok(linkWait() >= 20, `on its way (${linkWait()})`);
  open();
  while (!T.turnsWaiting()) await sleep(1);
  assert.equal(linkWait(), 0, 'it is here');
  assert.ok(pending() > 0, 'and not unpacked yet');
  T.paceTurns(false);
  await came;
  const src = read('public/js/render/index.js');
  assert.match(src, /slowLink = linkWait\(\) >= ARRIVE_MAX_MS && turnsWaiting\(\) < 2;/, 'uncover() asks the link and the queue');
  assert.match(src, /left && \(performance\.now\(\) - t0 < ARRIVE_MAX_MS \|\| !slowLink\)/, 'before it shows them');
});

test('R-2: a box is as big as its thing: the wagon is one crate, not a slab a tile wide for each wheel', () => {
  const size = (k) => models.placeholder(k).boundingBox.getSize(new THREE.Vector3());
  const body = size('wagon_merchant');
  for (const k of ['wagon_merchant:wheel_fl', 'machine_tractor:wheel_rr', 'machine_foreman:cog_a']) {
    const info = models.info(k);
    const s = size(k);
    assert.ok(s.x <= info.size[0] && s.z <= info.size[2] && s.x < body.x / 2 && s.z < body.z / 2, `${k}: ${s.toArray()}`);
  }
  assert.deepEqual([body.x, body.z].map((n) => +n.toFixed(2)), [3.2, 1.6], 'a thing with a footprint keeps its box');
});

test('R-2: the row outside the fence has its place in the order of arrival, by its distance, like everything in view', () => {
  const batch = createBatch({ name: 't3', material: new THREE.MeshBasicMaterial() });
  hidePlaceholders(true);
  const [a, b] = models.keys('decor:').slice(-2);
  batch.add(a, new THREE.Matrix4().makeTranslation(4, 0, 6));
  batch.add(a, new THREE.Matrix4().makeTranslation(40, 0, 6));
  batch.add(b, new THREE.Matrix4().makeTranslation(9, 0, 6));
  const seen = [];
  batch.missingWhere((x, z, k) => { seen.push([k, x]); return false; });
  assert.deepEqual(seen, [[a, 4], [a, 40], [b, 9]], 'every place of every model still on its way, with its key');
  hidePlaceholders(false);
  const src = read('public/js/render/index.js');
  const fn = src.slice(src.indexOf('  _firstModels() {'), src.indexOf('  firstFiles() {'));
  assert.match(fn, /for \(const b of R\.staticBatches\) b\.missingWhere\(\(x, z, k\) => \{ if \(seen\(x, z\)\) note\(k, far\(x, z\)\);/);
});

test('S5.5: the arrival starts from (nearly) nothing, passes full size a little and ends exactly there', () => {
  assert.equal(ARRIVE.dur, 0.25);
  assert.equal(arriveScale(0), 0.01);
  assert.equal(arriveScale(NaN), 0.01);
  assert.equal(arriveScale(1), 1);
  assert.equal(arriveScale(3), 1);
  let top = 0;
  for (let k = 0.02; k < 1; k += 0.02) { const s = arriveScale(k); assert.ok(s > 0); top = Math.max(top, s); }
  assert.ok(top > 1 && top < 1.15, `a small overshoot (${top})`);
});

test('S5.5: a tree that arrives grows; under reduced motion it stands there', async () => {
  resetAssetCache?.();
  const NOW = Date.UTC(2026, 9, 13, 18);
  const state = { meta: { farmSeed: 1, tz: 'Europe/Sofia', createdAt: NOW }, players: {},
    farm: { expansions: ['home'], objects: { t: { def: 'apple_tree', x: 24, z: 30, rot: 0, placedAt: NOW - 1e10, by: 'p1', readyAt: NOW - 1, cycle: 0 } } } };
  for (const motion of ['full', 'reduced']) {
    const layers = Object.fromEntries(['ground', 'crops', 'objects', 'gridFx', 'fx'].map((n) => [n, new THREE.Group()]));
    resetAssetCache?.();
    await models.init();
    let open; hold = new Promise((r) => { open = r; });
    hidePlaceholders(true);
    const view = createObjectsView(layers, { now: () => NOW });
    view.setMotion?.(motion);
    view.setState(state);
    open();
    await models.ready(view.keysWhere(() => true));
    await sleep(20);
    hidePlaceholders(false);
    assert.equal(view.placeholdersWhere(() => true), 0, motion);
    const m = new THREE.Matrix4();
    const size = (ms) => { view.update(0.016, ms); view.batches.trees.mesh.getMatrixAt(0, m); return m.getMaxScaleOnAxis(); };
    const first = size(10); const mid = size(100); const full = size(400);
    assert.ok(full > 0.5, `${motion}: it stands at its size (${full})`);
    if (motion === 'full') assert.ok(first < full * 0.35 && mid > first, `it grows (${first}, ${mid}, ${full})`);
    else assert.ok(first > full * 0.9, `${motion}: no growing from nothing (${first} of ${full})`);
  }
});

test('S5.5: the painting waits for the home, the fields, the farmers and everything within reach of mine, and no more', () => {
  const src = read('public/js/render/index.js');
  const fn = src.slice(src.indexOf('  _firstModels() {'), src.indexOf('  firstFiles() {'));
  for (const part of ['HOME_KEY.test(rec.key) && seen(', "rec.kind === 'plot' && seen(", "'rigKeysOf'", 'R.objects.keysWhere(close)', 'missingWhere(close)']) {
    assert.ok(fn.includes(part), part);
  }
  assert.ok(Number(/const CLOSE_M = (\d+)/.exec(src)[1]) >= 9, 'nothing appears within 6 m of the farmer (a building\'s centre lies ~3 m in)');
  const main = read('public/js/main.js');
  assert.match(main, /const wait = view\.firstFiles\(\)\.map\(modelPath\)/, 'what the painting waits for is what is fetched first: one list');
});

test('the farm\'s batches have their coloured shader from the start: the first plant and the first touch compile nothing', () => {
  const layers = Object.fromEntries(['ground', 'crops', 'objects', 'gridFx', 'fx'].map((n) => [n, new THREE.Group()]));
  const view = createObjectsView(layers, { now: () => 0 });
  for (const n of ['soil', 'crops', 'trees', 'statics', 'smalls']) {
    assert.ok(view.batches[n].mesh._colorsTexture, `${n}: three picks the shader by this texture (pinned three: check _initColorsTexture after an upgrade)`);
  }
});
