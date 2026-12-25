// Version 2, fixes of the finding rounds in the world (render/): what a moved object looks like in the hand, weeds in the
// snow, crops far away. On the game's own models. Run: node --test test/v2-world-fix.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { setFetcher, setManifest } from '../public/js/render/assets.js';
import { models } from '../public/js/render/models.js';
import { WORLD, addFoliageTint } from '../public/js/render/world-uniforms.js';
import { createGhost } from '../public/js/render/ghost.js';
import { createObjectsView } from '../public/js/render/objects-view.js';
import { dressCrop, FULL_FAR } from '../public/js/render/crop-dress.js';

const PUB = path.resolve(import.meta.dirname, '..', 'public');
setFetcher(async (url) => {
  const f = path.join(PUB, decodeURIComponent(String(url).split('?')[0]));
  if (!fs.existsSync(f)) return { ok: false, status: 404 };
  const b = fs.readFileSync(f);
  return { ok: true, status: 200, json: async () => JSON.parse(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
});
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PUB, 'assets/models/manifest.json')));
setManifest(MANIFEST);

function ghost() {
  const pen = new Proxy({}, { get: () => () => {}, set: () => true });
  globalThis.document ??= { createElement: () => ({ getContext: () => pen }) };
  const layer = new THREE.Group();
  const g = createGhost(layer);
  const at = () => { layer.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(g.outline); return { top: box.max.y, geo: g.outline.geometry, rim: g.outline.material.uniforms.uColor.value }; };
  return { g, at };
}

test('O-4: a tree in the hand is the tree that was picked up, at its own size; a new one is a sapling', async () => {
  await models.ready(['tree:plum_tree:ready', 'tree:plum_tree:sapling']);
  const { g, at } = ghost();
  g.show('plum_tree'); g.update({ x: 4, z: 4 }, true);
  const small = at();
  g.show('plum_tree', 0, { key: 'tree:plum_tree:ready', scale: 1.2 }); g.update({ x: 4, z: 4 }, true);
  const grown = at();
  assert.equal(grown.geo, models.geometryFor('tree:plum_tree:ready'));
  assert.ok(grown.top > small.top * 1.6, `${grown.top} m over ${small.top} m`);
  const tall = models.geometryFor('tree:plum_tree:ready'); tall.computeBoundingBox();
  assert.ok(Math.abs(grown.top - tall.boundingBox.max.y * 1.2) < 0.02, `an old tree keeps its size: ${grown.top} for ${tall.boundingBox.max.y}`);
  g.show('plum_tree'); g.update({ x: 4, z: 4 }, true);
  assert.ok(Math.abs(at().top - small.top) < 1e-6, 'and the next new one is small again');
});

test('O-4: on snow the ghost and its rim are darker than the ground; in summer the rim is white', () => {
  const { g, at } = ghost();
  const light = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const was = WORLD.uSeason.value;
  try {
    WORLD.uSeason.value = 1; g.show('well'); g.update({ x: 0, z: 0 }, true);
    assert.ok(light(at().rim) > 0.99);
    WORLD.uSeason.value = 3; g.update({ x: 0, z: 0 }, true);
    assert.ok(light(at().rim) < 0.3, 'dark enough to see on white');
    const ok = at().rim.clone(); g.update({ x: 0, z: 0 }, false);
    assert.ok(at().rim.r > at().rim.g * 4 && ok.g > ok.r, 'red still says no, green still says yes');
  } finally { WORLD.uSeason.value = was; }
});

/** What a crop's shape covers seen from the farm's camera (45 degrees down): m2 in all and of red fruit, and its triangles. */
function cover(geo) {
  const N = 96; const W = 3.2; const grid = new Uint8Array(N * N); const deep = new Float32Array(N * N).fill(-1e9);
  const P = geo.getAttribute('position'); const C = geo.getAttribute('color'); const I = geo.getIndex().array; const q = Math.SQRT1_2;
  const at = (i) => { const x = (P.getX(i) - P.getZ(i)) * q; const f = (P.getX(i) + P.getZ(i)) * q; const y = P.getY(i); return [((x / W) + 0.5) * N, (((y - f) * q) / W + 0.5) * N, (y + f) * q]; };
  for (let t = 0; t < I.length; t += 3) {
    const a = at(I[t]); const b = at(I[t + 1]); const c = at(I[t + 2]);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-9) continue;
    const red = C.getX(I[t]) > 1.4 * C.getY(I[t]) && C.getX(I[t]) > 0.2 ? 2 : 1;
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y <= Math.min(N - 1, Math.max(a[1], b[1], c[1])); y++) for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x <= Math.min(N - 1, Math.max(a[0], b[0], c[0])); x++) {
      const u = ((x + 0.5 - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y + 0.5 - a[1])) / area; const v = ((b[0] - a[0]) * (y + 0.5 - a[1]) - (x + 0.5 - a[0]) * (b[1] - a[1])) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const d = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]); const k = y * N + x;
      if (d > deep[k]) { deep[k] = d; grid[k] = red; }
    }
  }
  const m = (W / N) ** 2; let all = 0; let red = 0;
  for (const g of grid) { if (g) all++; if (g === 2) red++; }
  return { all: all * m, red: red * m, tris: I.length / 3 };
}

test('L1-05: a bed far away keeps its mass and its ripe colour, for fewer triangles than the full crop', async () => {
  const keys = Object.keys(MANIFEST.keys).filter((k) => /^crop:[a-z_]+:[23]$/.test(k) && MANIFEST.keys[`${k}:far`]);
  assert.ok(keys.length > 40, `${keys.length} crops with a far twin`);
  await models.ready([...keys, ...keys.map((k) => `${k}:far`)]);
  for (const k of keys) {
    if (FULL_FAR.has(k)) { assert.ok(MANIFEST.keys[k].tris <= 620, `${k} is drawn whole: ${MANIFEST.keys[k].tris}`); continue; }
    const near = cover(dressCrop(k, models.geometryFor(k))); const far = cover(dressCrop(`${k}:far`, models.geometryFor(`${k}:far`)));
    assert.ok(far.all >= near.all * 0.66, `${k}: ${far.all.toFixed(2)} of ${near.all.toFixed(2)} m2`);
    assert.ok(far.tris <= near.tris, `${k}: ${far.tris} of ${near.tris} triangles`);
    if (k.endsWith(':3') && near.red > 0.12) assert.ok(far.red >= near.red * 0.3, `${k}: ${far.red.toFixed(2)} of ${near.red.toFixed(2)} m2 of ripe colour`);
  }
});

test('L1-05: the added fruit faces outwards and stays over its plot', async () => {
  await models.ready(['crop:pepper:3:far']);
  const g = dressCrop('crop:pepper:3:far', models.geometryFor('crop:pepper:3:far'));
  const P = g.getAttribute('position'); const n = g.getAttribute('normal'); const I = g.getIndex().array; const C = g.getAttribute('color');
  let seen = 0;
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(P, I[t + k]));
    if (C.getX(I[t]) <= 1.4 * C.getY(I[t])) continue;
    const face = b.clone().sub(a).cross(c.clone().sub(a));
    assert.ok(face.dot(new THREE.Vector3().fromBufferAttribute(n, I[t])) > 0); seen++;
    for (const p of [a, b, c]) assert.ok(Math.max(Math.abs(p.x), Math.abs(p.z)) < 1.06);
  }
  assert.equal(seen, 80);
});

test('N-3: no snow lies on a weed, also after a hover; a rock keeps its snow', async () => {
  await models.ready(['debris:weed', 'debris:rock']);
  const now = Date.UTC(2026, 11, 24, 12);
  const layers = Object.fromEntries(['ground', 'crops', 'objects', 'gridFx', 'fx'].map((n) => [n, new THREE.Group()]));
  const view = createObjectsView(layers, { now: () => now });
  view.setState({ meta: { farmSeed: 1, tz: 'Europe/Sofia', createdAt: now }, players: {}, farm: { expansions: ['home'], objects: { w: { def: 'weed', x: 10, z: 10, rot: 0 }, r: { def: 'rock', x: 12, z: 10, rot: 0 } } } });
  const { mesh } = view.batches.smalls; const c = new THREE.Vector4();
  const alphas = () => { const out = []; for (let i = 0; i < 2; i++) out.push(mesh.getColorAt(i, c).w); return out.sort(); };
  assert.deepEqual(alphas(), [0, 1]);
  view.hover('w'); view.hover('r'); view.hover(null);
  assert.deepEqual(alphas(), [0, 1], 'the hover light leaves the alpha alone');
  const r = { def: 'rock', x: 12, z: 10, rot: 0 };
  view.setState({ meta: { farmSeed: 1, tz: 'Europe/Sofia', createdAt: now }, players: {}, farm: { expansions: ['home'], objects: { r } } });
  view.setState({ meta: { farmSeed: 1, tz: 'Europe/Sofia', createdAt: now }, players: {}, farm: { expansions: ['home'], objects: { r, s: { ...r, x: 14 } } } });
  assert.deepEqual(alphas(), [1, 1], 'what takes a pulled weed\'s place in the batch wears its snow');
});

test('the snow on objects reads both signs of the instance alpha', () => {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  addFoliageTint(mat, { autumn: 0.35, kind: 'object' });
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  mat.onBeforeCompile(shader, null);
  assert.ok(shader.fragmentShader.includes('cov * min( vColor.a, 1.0 )'), 'below 1: less snow');
  assert.ok(shader.fragmentShader.includes('clamp( vColor.a - 1.0, 0.0, 1.0 )'), 'over 1: a roof painted white');
});
