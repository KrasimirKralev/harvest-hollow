// v2 `builds` lane: the snow blankets (render/snowcap.js) and the string lights (render/string-lights.js) in Node, on the
// game's own models. Run: node --test test/snowcap.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { setFetcher, setManifest } from '../public/js/render/assets.js';
import { models } from '../public/js/render/models.js';
import { snowCap, capSteps, capKeyOf, createSnowCaps, SNOW } from '../public/js/render/snowcap.js';
import { siteGeometry } from '../public/js/render/yard-view.js';
import { createBatch, mirrorBatch } from '../public/js/render/instancing.js';
import { bulbsAlong, BULB, createStringLights } from '../public/js/render/string-lights.js';

const PUB = path.resolve(import.meta.dirname, '..', 'public');
setFetcher(async (url) => {
  const f = path.join(PUB, decodeURIComponent(String(url).split('?')[0]));
  if (!fs.existsSync(f)) return { ok: false, status: 404 };
  const b = fs.readFileSync(f);
  return { ok: true, status: 200, json: async () => JSON.parse(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
});
setManifest(JSON.parse(fs.readFileSync(path.join(PUB, 'assets/models/manifest.json'))));
const KEYS = ['building:farmhouse', 'building:farmhouse:3', 'building:barn', 'building:barn:3', 'building:bakery', 'building:dairy', 'building:preserves', 'home:coop', 'home:cow_barn:g2'];
await models.ready(KEYS);

/** Rays straight down on the up-facing triangles of arrays: the highest y over (x, z), or null. */
function topAt(pos, idx, x, z, minNy = 0) {
  let best = null;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3; const b = idx[t + 1] * 3; const c = idx[t + 2] * 3;
    const e1x = pos[b] - pos[a]; const e1z = pos[b + 2] - pos[a + 2]; const e2x = pos[c] - pos[a]; const e2z = pos[c + 2] - pos[a + 2];
    const n = e1z * e2x - e1x * e2z;
    if (n <= 1e-7) continue;
    const px = x - pos[a]; const pz = z - pos[a + 2];
    const u = (pz * e2x - px * e2z) / n; const v = (e1z * px - e1x * pz) / n;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const y = pos[a + 1] + u * (pos[b + 1] - pos[a + 1]) + v * (pos[c + 1] - pos[a + 1]);
    if (y > minNy && (best === null || y > best)) best = y;
  }
  return best;
}

for (const key of KEYS) test(`snow on ${key}: sound, light and nothing of the roof shows through`, () => {
  const geo = models.geometryFor(key);
  const cap = snowCap(geo);
  assert.ok(cap, 'a roof carries snow');
  assert.ok(cap.tris <= 2400, `${cap.tris} triangles`);
  const n = cap.position.length / 3;
  for (const a of [cap.position, cap.normal, cap.color, cap.lift]) for (const v of a) assert.ok(Number.isFinite(v));
  for (let i = 0; i < n; i++) assert.ok(Math.abs(Math.hypot(cap.normal[i * 3], cap.normal[i * 3 + 1], cap.normal[i * 3 + 2]) - 1) < 1e-3, 'unit normals');
  for (const i of cap.index) assert.ok(i < n);
  // every spot under the snow: the snow stands above the roof (a chimney or a post beside it may stand higher)
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox; const P = geo.getAttribute('position').array; const I = geo.getIndex().array;
  let covered = 0; let poke = 0;
  for (let x = min.x; x < max.x; x += 0.31) for (let z = min.z; z < max.z; z += 0.31) {
    const s = topAt(cap.position, cap.index, x, z); const r = topAt(P, I, x, z);
    if (s === null || r === null) continue;
    covered++;
    if (r > s + 0.005 && r < s + 0.3) poke++;
  }
  assert.ok(covered > 20, `${covered} spots covered`);
  assert.ok(poke <= Math.max(1, covered * 0.02), `${poke} of ${covered} spots show the roof`);
  // soft: neighbouring normals never break at a visible crease on the blanket's top
  let sharp = 0; let edges = 0;
  for (let t = 0; t < cap.index.length; t += 3) for (let m = 0; m < 3; m++) {
    const a = cap.index[t + m]; const b = cap.index[t + ((m + 1) % 3)];
    if (cap.lift[a] < 0.05 || cap.lift[b] < 0.05 || cap.normal[a * 3 + 1] < 0.35 || cap.normal[b * 3 + 1] < 0.35) continue;      // the lip turns under on purpose
    edges++;
    if (cap.normal[a * 3] * cap.normal[b * 3] + cap.normal[a * 3 + 1] * cap.normal[b * 3 + 1] + cap.normal[a * 3 + 2] * cap.normal[b * 3 + 2] < 0.6) sharp++;
  }
  assert.ok(sharp < edges * 0.05, `${sharp} of ${edges} edges break sharply`);
});

test('the same model gives the same snow, and it is made in small steps', () => {
  const geo = models.geometryFor('building:barn:3');
  const a = snowCap(geo); const b = snowCap(geo);
  assert.deepEqual(a.position, b.position);
  const it = capSteps(geo); let n = 0; while (!it.next().done) n++;
  assert.ok(n >= 8, `${n} pauses for the frame budget`);
  assert.equal(snowCap(new THREE.BoxGeometry(0.6, 0.4, 0.6).toNonIndexed().setIndex([0, 1, 2])), null, 'nothing low or tiny carries a blanket');
  assert.ok(SNOW.thick < 0.35);
});

test('which models wear snow: buildings and pens with their far twins on one cap; not doors, sails, fences, ponds or crops', () => {
  assert.equal(capKeyOf('building:barn'), 'building:barn');
  assert.equal(capKeyOf('building:barn:far'), 'building:barn', 'a zoom never swaps a roof\'s snow');
  assert.equal(capKeyOf('home:coop:g1:far'), 'home:coop:g1');
  assert.equal(capKeyOf('hh:hh-yard-site-3'), 'hh:hh-yard-site-3', 'the village piece on the yard, once it has a roof');
  assert.equal(capKeyOf('hh:hh-yard-site-2'), null);
  assert.ok(snowCap(siteGeometry(3)).tris > 100); assert.equal(snowCap(siteGeometry(2)), null);
  assert.equal(capKeyOf('home:duck_pond:g1'), 'home:duck_pond:g1', 'the duck house is a roof too (its pond is water: world-uniforms.js)');
  for (const k of ['building:barn:door1', 'building:mill:sails', 'building:greenhouse', 'decor:picket_fence:rail', 'decor:pond', 'crop:wheat:4', 'prop:log', 'hh:plot', 'missing:x', null]) assert.equal(capKeyOf(k), null, String(k));
});

function world() {
  const statics = createBatch({ name: 'statics', material: new THREE.MeshLambertMaterial(), instances: 64, vertices: 1 << 17, indices: 1 << 18 });
  const twins = createBatch({ name: 'twins', material: new THREE.MeshLambertMaterial(), instances: 64, vertices: 1 << 17, indices: 1 << 18 });
  mirrorBatch(statics, twins, (k) => k);
  const snow = createSnowCaps({ statics, material: new THREE.MeshLambertMaterial(), geometryFor: (k) => models.geometryFor(k) });
  return { statics, snow };
}
const run = (snow, t = 1, until = 400) => { let n = 0; while (snow.update(true, t + n / 60, { x: 0, z: 0 }) && n < until) n++; return n; };

test('the farm\'s snow follows its buildings: built lazily, only in winter; hidden, moved and removed with them', () => {
  const { statics, snow } = world();
  const m = new THREE.Matrix4().makeTranslation(10, 0, 20);
  const h = statics.add('building:bakery', m);
  const door = statics.add('building:barn:door1', m);
  assert.equal(snow.update(false, 0), 0, 'summer: nothing to do');
  assert.equal(snow.stats().built, 0, 'summer builds nothing');
  assert.equal(snow.mesh.visible, false);
  run(snow);
  assert.equal(snow.stats().built, 1, 'the door carries none');
  assert.equal(snow.mesh.visible, true);
  assert.equal(snow.eaves().length, 1);
  assert.equal(snow.update(true, 99), 0, 'at rest it asks for no frame');
  const count = snow.stats().shown;
  let told = 0; snow.onChange(() => { told++; });
  statics.setVisible(h, false);
  assert.equal(snow.eaves().length, 0, 'hidden while dragged');
  statics.setVisible(h, true);
  statics.setMatrix(h, new THREE.Matrix4().makeTranslation(30, 0, 5));
  assert.equal(snow.eaves()[0].m.elements[12], 30);
  statics.add('building:bakery', m);
  assert.equal(snow.stats().shown, count + 1, 'a second bakery wears the same cap at once');
  statics.setKey(h, 'building:bakery:far');
  assert.equal(snow.stats().shown, count + 1, 'its far twin keeps it');
  statics.remove(h); statics.remove(door);
  assert.equal(snow.stats().shown, count);
  assert.ok(told >= 5);
  snow.update(false, 100);
  assert.equal(snow.mesh.visible, false, 'spring: gone');
});

test('no roof stands bare in winter: it is painted white until its blanket lies on it, and only then', () => {
  const { statics, snow } = world();
  const alpha = (h) => +statics.mesh.getColorAt(h, new THREE.Vector4()).w.toFixed(3);
  const m = new THREE.Matrix4();
  const h = statics.add('building:bakery', m); const door = statics.add('building:barn:door1', m);
  snow.update(false, 0);
  assert.equal(alpha(h), 1, 'summer: its own colours');
  let t = 0.016; snow.update(true, t);
  assert.equal(alpha(h), 2, 'the first winter frame: white, the blanket is not made yet');
  assert.equal(alpha(door), 1, 'a door is no roof');
  const late = statics.add('building:preserves', m);
  assert.equal(alpha(late), 2, 'a building that comes later is white from its first frame');
  statics.setColor(h, new THREE.Color(1.1, 1.1, 1.1));
  assert.equal(alpha(h), 2, 'touching it does not take the snow off');
  let last = 2;
  for (let i = 0; i < 4000 && alpha(late) > 1; i++) { t += 0.016; snow.update(true, t); assert.ok(alpha(h) <= last, 'it only goes down'); last = alpha(h); }
  assert.equal(alpha(h), 1); assert.equal(alpha(late), 1, 'the blanket is up: the eaves show their own colour');
  statics.setKey(h, 'building:dairy');
  assert.equal(alpha(h), 2, 'a new shape waits for its own blanket');
  snow.update(false, t);
  assert.equal(alpha(h), 1, 'spring');
  snow.update(true, t);
  assert.equal(alpha(h), 2);
  statics.remove(h);
  assert.equal(alpha(statics.add('building:barn:door1', m)), 1, 'whatever takes its place in the batch is not white');
});

test('a blanket taken away while it still came up leaves nothing of that to the next one in its place', () => {
  const { statics, snow } = world(); const m = new THREE.Matrix4();
  const first = statics.add('building:bakery', m); run(snow);
  snow.update(false, 500); statics.remove(first);
  const h = statics.add('building:bakery', m);
  snow.update(true, 501);                                      // the snow comes back: this one starts to settle
  const slot = 1; const alpha = () => snow.mesh.getColorAt(slot, new THREE.Vector4()).w;       // (0 is the empty stand-in)
  assert.ok(alpha() < 1, 'on its way up');
  statics.remove(h);
  statics.add('building:bakery', m);
  assert.equal(alpha(), 1, 'a building set down in winter wears its whole blanket at once');
});

test('the boot curtain waits for the roofs in view, and never for long', async () => {
  const { statics, snow } = world();
  statics.add('building:preserves', new THREE.Matrix4().makeTranslation(4, 0, 4));
  await snow.ready(() => true);                               // not winter: at once
  snow.update(true, 0);
  let ok = false;
  const p = snow.ready(() => true, { ms: 2000 }).then(() => { ok = true; });
  run(snow);
  await p;
  assert.ok(ok);
  assert.equal(snow.stats().built, 1);
});

test('under the boot\'s painting no frame runs: the snow takes its own turns, and a roof whose model is still on its way holds nothing up', async () => {
  const { statics, snow } = world();
  statics.add('building:preserves', new THREE.Matrix4().makeTranslation(4, 0, 4));
  statics.add('building:not_here_yet', new THREE.Matrix4().makeTranslation(8, 0, 4));
  snow.update(true, 0);
  const t0 = performance.now();
  await snow.ready(() => true, { ms: 5000, drive: true });
  assert.equal(snow.stats().built, 1);
  assert.ok(performance.now() - t0 < 4000, 'done when nothing more can be built, not at the deadline');
});

test('string lights: an even gap along the eaves, near the roof\'s edge; only winter shows them', () => {
  const pts = bulbsAlong([[0, 3, 0], [5, 3, 0], [5, 3, 4]]);
  assert.equal(pts.length, Math.floor(9 / BULB.gap));
  for (const p of pts) assert.ok(p[1] <= 3 && p[1] >= 3 - BULB.sag - 1e-6);
  assert.deepEqual(bulbsAlong([[0, 0, 0], [0.5, 0, 0]]), [], 'a crumb of an edge hangs none');
  const layer = new THREE.Group();
  const s = createStringLights(layer);
  const cap = snowCap(models.geometryFor('building:farmhouse'));
  s.set([{ key: 'building:farmhouse', m: new THREE.Matrix4(), runs: cap.eaves }]);
  assert.ok(s.count > 20 && s.count < 160, `${s.count} bulbs on the farmhouse`);
  assert.equal(s.update(true), true);
  assert.equal(s.update(false), false);
  const A = s.mesh.geometry.getAttribute('aBulb');
  for (let i = 0; i < s.count; i++) assert.ok(A.getY(i) > 1.2, 'never on the ground');
});

test('string lights hang on a wire at the roof\'s own edge, also where the snow slid back from it', () => {
  const geo = models.geometryFor('building:barn'); const cap = snowCap(geo);
  const P = geo.getAttribute('position').array; const I = geo.getIndex().array;
  let n = 0; let near = 0;
  for (const run of cap.eaves) for (const [x, y, z] of run) {
    n++;
    // some roof within a third of a metre, close to the bulb's own height: it hangs from something
    let hit = false;
    for (let a = 0; a < 12 && !hit; a++) for (const r of [0.05, 0.18, 0.33]) { const t = topAt(P, I, x + Math.cos(a * 0.5236) * r, z + Math.sin(a * 0.5236) * r); if (t !== null && Math.abs(t - y) < 0.45) { hit = true; break; } }
    if (hit) near++;
  }
  assert.ok(n > 20);
  assert.ok(near >= n * 0.95, `${near} of ${n} points of the string are at the roof`);
  const s = createStringLights(new THREE.Group());
  s.set([{ key: 'building:barn', m: new THREE.Matrix4(), runs: cap.eaves }]);
  const A = s.mesh.geometry.getAttribute('aBulb'); const X = s.mesh.geometry.getAttribute('aNext'); let wired = 0;
  for (let i = 0; i < s.count; i++) if (X.getW(i)) { wired++; assert.ok(Math.hypot(X.getX(i) - A.getX(i), X.getY(i) - A.getY(i), X.getZ(i) - A.getZ(i)) < BULB.gap * 1.6, 'a wire joins neighbours only'); }
  assert.ok(wired > s.count * 0.8);
});

test('the snow slides off the low eaves in places: the roof\'s colour shows there, and never at the ridge', () => {
  const geo = models.geometryFor('building:barn');
  const full = snowCap(geo, { slide: 0 }); const cap = snowCap(geo);
  const area = (c) => { let s = 0; for (let t = 0; t < c.index.length; t += 3) { const [a, b, d] = [0, 1, 2].map((m) => c.index[t + m] * 3); const n = (c.position[b + 2] - c.position[a + 2]) * (c.position[d] - c.position[a]) - (c.position[b] - c.position[a]) * (c.position[d + 2] - c.position[a + 2]); if (n > 0) s += n / 2; } return s; };
  const k = area(cap) / area(full);
  assert.ok(k > 0.72 && k < 0.97, `${(k * 100).toFixed(0)} % of the full blanket`);
  const top = (c) => { let y = -1; for (let i = 1; i < c.position.length; i += 3) y = Math.max(y, c.position[i]); return y; };
  assert.ok(Math.abs(top(cap) - top(full)) < 0.12, 'the ridge keeps its snow');
});

for (const key of ['building:barn', 'building:bakery', 'building:farmhouse']) test(`${key}: the blanket has no shard, and no edge of the roof cuts through it`, () => {
  const geo = models.geometryFor(key); const cap = snowCap(geo); const { index, position: C } = cap;
  // every corner has one open edge out at the most: two parts never hang together by a single point
  const N = C.length / 3; const has = new Set(); const outs = new Map();
  for (let t = 0; t < index.length; t += 3) for (let m = 0; m < 3; m++) has.add(index[t + m] * N + index[t + ((m + 1) % 3)]);
  for (let t = 0; t < index.length; t += 3) for (let m = 0; m < 3; m++) { const a = index[t + m]; if (!has.has(index[t + ((m + 1) % 3)] * N + a)) outs.set(a, (outs.get(a) || 0) + 1); }
  assert.equal([...outs.values()].filter((o) => o > 1).length, 0);
  // the model's edges, a point every 8 cm (a ridge beam's tip once showed as a dark tick)
  const top = [];                                      // the blanket's top without its rolled lip
  for (let t = 0; t < index.length; t += 3) if ([0, 1, 2].every((m) => cap.color[index[t + m] * 3 + 2] >= 0.965 && cap.lift[index[t + m]] >= 0.05 && Math.abs(cap.color[index[t + m] * 3] - 0.85) > 1e-4)) top.push(index[t], index[t + 1], index[t + 2]);
  const P = geo.getAttribute('position').array; const I = geo.getIndex().array; const seen = new Set(); let poke = 0;
  for (let t = 0; t < I.length; t += 3) for (let m = 0; m < 3; m++) {
    const a = I[t + m] * 3; const b = I[t + ((m + 1) % 3)] * 3;
    if (P[a + 1] < SNOW.minY && P[b + 1] < SNOW.minY) continue;
    const n = Math.max(1, Math.ceil(Math.hypot(P[a] - P[b], P[a + 2] - P[b + 2]) / 0.08));
    for (let s = 0; s < n; s++) {
      const p = [0, 1, 2].map((d) => P[a + d] + ((P[b + d] - P[a + d]) * s) / n); const id = p.map((v) => v.toFixed(2)).join();
      if (seen.has(id)) continue;
      seen.add(id);
      const y = topAt(C, top, p[0], p[2]);
      if (y === null || p[1] <= y + 0.002 || p[1] >= y + 0.1) continue;
      // a chimney's bricks climb out of the snow and go on up: the snow lies against them since v2 `polish`
      const up = Math.max(...[0, 1, 2, 3, 4].map((k) => topAt(P, I, p[0] + [0, 0.2, -0.2, 0, 0][k], p[2] + [0, 0, 0, 0.2, -0.2][k]) ?? 0));
      if (up < y + 0.4) poke++;
    }
  }
  assert.ok(poke <= 4, `${poke} points of the roof's edges show`);
});
