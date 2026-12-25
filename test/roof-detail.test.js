// v2 `builds` lane: roof tiles and gable boards (render/roof-detail.js). Run: node --test test/roof-detail.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { setFetcher, setManifest } from '../public/js/render/assets.js';
import { models } from '../public/js/render/models.js';
import { surfKinds, surfaced, addRoofDetail, ROOF } from '../public/js/render/roof-detail.js';
import { createBatch } from '../public/js/render/instancing.js';

const PUB = path.resolve(import.meta.dirname, '..', 'public');
setFetcher(async (url) => {
  const f = path.join(PUB, decodeURIComponent(String(url).split('?')[0]));
  if (!fs.existsSync(f)) return { ok: false, status: 404 };
  const b = fs.readFileSync(f);
  return { ok: true, status: 200, json: async () => JSON.parse(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
});
setManifest(JSON.parse(fs.readFileSync(path.join(PUB, 'assets/models/manifest.json'))));
const KEYS = ['building:farmhouse', 'building:farmhouse:far', 'building:barn', 'building:preserves', 'home:coop', 'building:greenhouse', 'decor:picket_fence'];
await models.ready(KEYS);
/** The area (m2) of each kind on a model. */
function areas(key) {
  const g = surfaced(key, models.geometryFor(key)); const S = g.getAttribute('aSurf').array; const P = g.getAttribute('position').array; const I = g.getIndex().array; const out = [0, 0, 0, 0];
  const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
  for (let t = 0; t < I.length; t += 3) { a.fromArray(P, I[t] * 3); b.fromArray(P, I[t + 1] * 3); c.fromArray(P, I[t + 2] * 3); const k = S[I[t] * 4]; assert.ok(k >= 0 && k <= 3); out[k] += b.sub(a).cross(c.sub(a)).length() / 2; }
  return out;
}

test('roofs get tiles, the porch too; the preserves gable gets boards; glass and fences stay plain', () => {
  assert.ok(areas('building:farmhouse')[1] > 50, 'both roofs and the porch');
  assert.ok(areas('building:farmhouse:far')[1] > 30, 'the far twin wears the same tiles');
  assert.ok(areas('building:barn')[1] > 60);
  assert.ok(areas('building:preserves')[2] > 3.5, 'the gable end');
  assert.ok(areas('home:coop')[1] > 8);
  assert.ok(areas('home:coop')[3] > 20, 'the pen floor');
  assert.equal(areas('building:farmhouse')[3], 0, 'only pens have one');
  assert.deepEqual(areas('building:greenhouse').slice(1), [0, 0, 0]);
  const f = models.geometryFor('decor:picket_fence');
  if (f) assert.deepEqual(areas('decor:picket_fence').slice(1), [0, 0, 0]);
});

test('the courses run level: v climbs the slope in metres, u runs along the eave', () => {
  // one 4 x 3 m slope at 45 degrees, facing +z, eave at y = 2
  const P = new Float32Array([-2, 2, 2, 2, 2, 2, 2, 4.1213, -0.1213, -2, 4.1213, -0.1213]); const s = Math.SQRT1_2;
  const N = new Float32Array([0, s, s, 0, s, s, 0, s, s, 0, s, s]);
  const o = surfKinds(P, N, new Uint16Array([0, 1, 2, 0, 2, 3]));
  assert.equal(o[0], 1);
  assert.equal(o[2], o[6], 'the eave is one course'); assert.equal(o[10], o[14], 'the ridge too');
  assert.ok(Math.abs(o[10] - o[2] - 300) <= 1, 'v counts centimetres up the slope');
  assert.ok(Math.abs(Math.abs(o[5] - o[1]) - 400) <= 1, 'u centimetres along the eave');
});

test('the shared model stays as it was, and a batch takes placeholders, own shapes and models together', () => {
  const geo = models.geometryFor('building:farmhouse');
  const g = surfaced('building:farmhouse', geo);
  assert.equal(geo.getAttribute('aSurf'), undefined);
  assert.equal(g.getAttribute('position'), geo.getAttribute('position'), 'no copy of the arrays');
  const b = createBatch({ name: 'statics', material: new THREE.MeshLambertMaterial(), instances: 8, vertices: 1 << 15, indices: 1 << 16, finish: surfaced });
  b.add('building:bakery', new THREE.Matrix4());        // not loaded: its placeholder
  b.define('own', new THREE.BufferGeometry().copy(geo));
  b.add('own', new THREE.Matrix4());
  b.add('building:farmhouse', new THREE.Matrix4());
  assert.equal(b.count, 3);
  assert.ok(b.mesh.geometry.getAttribute('aSurf'));
});

test('the tiles find their place in the shader and fade by the pixel\'s size', () => {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  addRoofDetail(mat);
  const src = THREE.ShaderLib.lambert; const sh = { uniforms: {}, vertexShader: src.vertexShader, fragmentShader: src.fragmentShader };
  mat.onBeforeCompile(sh, null);
  assert.ok(sh.vertexShader.includes('attribute vec4 aSurf') && sh.vertexShader.includes('hhSurf = vec3( aSurf.x'));
  assert.ok(sh.fragmentShader.includes('fwidth( hhSurf.z )') && sh.fragmentShader.includes(ROOF.row.toFixed(2)));
});
