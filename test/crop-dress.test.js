// v2 `builds` lane: fuller crops and the ripe sign (render/crop-dress.js). Run: node --test test/crop-dress.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { setFetcher, setManifest } from '../public/js/render/assets.js';
import { models } from '../public/js/render/models.js';
import { dressCrop, FAR, addRipeSign, THIN, DRESS } from '../public/js/render/crop-dress.js';
import { addBedLook, soilSign } from '../public/js/render/soil-look.js';
import { createBatch } from '../public/js/render/instancing.js';
import { ripeColorOf } from '../public/js/render/objects-view.js';

const PUB = path.resolve(import.meta.dirname, '..', 'public');
setFetcher(async (url) => {
  const f = path.join(PUB, decodeURIComponent(String(url).split('?')[0]));
  if (!fs.existsSync(f)) return { ok: false, status: 404 };
  const b = fs.readFileSync(f);
  return { ok: true, status: 200, json: async () => JSON.parse(b), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
});
setManifest(JSON.parse(fs.readFileSync(path.join(PUB, 'assets/models/manifest.json'))));
const KEYS = models.keys('').filter((k) => /^crop:[a-z_]+:[0-3](:far)?$/.test(k));
await models.ready(KEYS);

test('every crop fits its own plot, keeps its attributes, and its model is never changed', () => {
  assert.ok(KEYS.length > 100, `${KEYS.length} crop models`);
  for (const key of KEYS) {
    const geo = models.geometryFor(key);
    const before = geo.getAttribute('position').array.slice();
    const g = dressCrop(key, geo);
    assert.deepEqual(geo.getAttribute('position').array, before, `${key}: the shared model is untouched`);
    g.computeBoundingBox();
    const { min, max } = g.boundingBox;
    assert.ok(Math.max(-min.x, max.x, -min.z, max.z) <= DRESS.wide + 0.001, `${key} reaches ${Math.max(-min.x, max.x, -min.z, max.z).toFixed(2)} m out`);
    for (const a of Object.keys(geo.attributes)) assert.ok(g.getAttribute(a), `${key}: ${a}`);
    assert.ok(g.getIndex(), key);
    for (const v of g.getAttribute('position').array) if (!Number.isFinite(v)) assert.fail(key);
  }
});

test('thin crops stand twice as full once they have sprouted; the others keep their triangles', () => {
  for (const id of ['wheat', 'rice', 'sugarcane', 'corn', 'tomato', 'pumpkin']) for (const st of [0, 1, 2, 3]) for (const f of ['', ':far']) {
    const key = `crop:${id}:${st}${f}`;
    const geo = models.geometryFor(key);
    if (!geo) continue;
    const n = dressCrop(key, geo).getIndex().count / geo.getIndex().count;
    // a far twin has its own number of copies (v2, L1-05), and a ripe red one its fruit
    if (f && st >= 2 && FAR[id]) assert.ok(n >= FAR[id][st - 2] && n < FAR[id][st - 2] + 1, `${key}: ${n}`);
    else assert.equal(n, THIN.has(id) && st >= 1 ? 2 : 1, key);
  }
  const giant = new THREE.BoxGeometry();
  assert.equal(dressCrop('crop:wheat:giant', giant), giant, 'a giant crop is drawn as it is');
});

test('the crops batch draws the dressed shape', () => {
  const b = createBatch({ name: 'crops', material: new THREE.MeshLambertMaterial(), instances: 4, vertices: 1 << 14, indices: 1 << 15, prepare: dressCrop });
  b.add('crop:wheat:3', new THREE.Matrix4());
  const one = models.geometryFor('crop:wheat:3').getAttribute('position').count;
  assert.equal(b.stats().vertices, one * 2);
});

test('the ripe sign is keyed on the instance colour every ripe crop gets, and both patches find their places in the shader', () => {
  for (const id of ['wheat', 'raspberry', 'corn']) { const c = ripeColorOf(id); assert.ok(c.r - c.b > 0.02, id); }
  for (const [add, marks] of [[addRipeSign, ['hhRipeV = vec3( hhTip', 'hhLit']], [addBedLook, ['hhBedRipe = step', 'hhFlank', 'uBedNight ) )']]]) {
    const mat = new THREE.MeshLambertMaterial();
    add(mat);
    const src = THREE.ShaderLib.lambert;
    const shader = { uniforms: {}, vertexShader: src.vertexShader, fragmentShader: src.fragmentShader };
    mat.onBeforeCompile(shader, null);
    for (const m of marks) assert.ok((shader.vertexShader + shader.fragmentShader).includes(m), m);
    assert.ok(mat.customProgramCacheKey().length > 4);
  }
});

test('golden soil reads from its first level: a hem round the bed that grows with the level, and no snow drifts over it (QA 0-9)', () => {
  const mat = new THREE.MeshLambertMaterial();
  addBedLook(mat);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  mat.onBeforeCompile(shader, null);
  const hem = /hhGold = max\( hhGold,.*\( ([\d.]+) \+ hhBedL\.w \* ([\d.]+) \) \);/.exec(shader.fragmentShader);
  assert.ok(hem, 'the hem is in the shader');
  const [base, step] = [Number(hem[1]), Number(hem[2])];
  assert.ok(base + step >= 0.4 && step > 0 && base + 3 * step < 0.7, 'level 1 is strong enough, each level is stronger, none looks like a ripe lip');
  assert.match(shader.fragmentShader, /float hhDrift = .*step\( hhBedL\.w, 0\.5 \);/, 'snow drifts over plain soil only');
});

test('a bed carries its golden soil level beside its colour, and a hover keeps it', () => {
  const v = new THREE.Vector4(); const c = new THREE.Color(0.66, 0.6, 0.58);
  for (const soil of [0, 1, 2, 3]) for (const k of [1, 1.14]) {
    soilSign(v, c, { soil, k });
    assert.equal(v.w, 1 + soil);
    assert.ok(Math.abs(v.x - c.r * k) < 1e-9);
  }
  assert.equal(soilSign(v, c).w, 1, 'plain soil');
});
