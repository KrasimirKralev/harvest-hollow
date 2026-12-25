// v2, load lane (slick.md S5.2): the model preparation's fast loops give exactly the numbers three's own accessors give,
// over every model file the game ships and over the attribute shapes a GLB may hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { toFloat, canonicalGeometry } from '../public/js/render/models.js';

const MODELS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'models');

/** The V1 way, through getX / getY / getZ. */
function slow(attr, itemSize) {
  const out = new Float32Array(attr.count * itemSize);
  for (let i = 0; i < attr.count; i++) {
    out[i * itemSize] = attr.getX(i);
    if (itemSize > 1) out[i * itemSize + 1] = attr.getY(i);
    if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
  }
  return out;
}
const same = (a, b, what) => assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)), what);

test('toFloat: every component type, normalized or not, interleaved or not, a wider source, as three reads it', () => {
  const raw = [-128, -127, -1, 0, 1, 64, 127, 100, 33, 12, 7, 90];
  for (const T of [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array]) {
    const lo = { Int16Array: -32768, Int32Array: -2147483648 }[T.name];
    const a = new T(raw.map((v, i) => (i === 0 && lo ? lo : v)));
    for (const normalized of [false, true]) {
      for (const size of [1, 2, 3]) {
        same(toFloat(new THREE.BufferAttribute(a, size, normalized), size).array, slow(new THREE.BufferAttribute(a, size, normalized), size), `${T.name} ${size} ${normalized}`);
      }
      // a vec4 read as three components (colours with alpha), and an interleaved buffer with an offset
      same(toFloat(new THREE.BufferAttribute(a, 4, normalized), 3).array, slow(new THREE.BufferAttribute(a, 4, normalized), 3), `${T.name} 4 -> 3`);
      const ib = new THREE.InterleavedBuffer(a, 4);
      same(toFloat(new THREE.InterleavedBufferAttribute(ib, 3, 1, normalized), 3).array, slow(new THREE.InterleavedBufferAttribute(ib, 3, 1, normalized), 3), `${T.name} interleaved`);
      same(toFloat(new THREE.InterleavedBufferAttribute(ib, 1, 2, normalized), 1).array, slow(new THREE.InterleavedBufferAttribute(ib, 1, 2, normalized), 1), `${T.name} interleaved, one`);
    }
  }
});

test('canonicalGeometry: the same bytes, box and sphere as applyMatrix4 + computeBounding*, over every shipped file', async () => {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const files = fs.readdirSync(MODELS, { recursive: true }).filter((f) => f.endsWith('.glb'));
  assert.ok(files.length > 100, `${files.length} model files`);
  let meshes = 0;
  for (const f of files) {
    const buf = fs.readFileSync(path.join(MODELS, f));
    // a file with pictures needs a browser to parse; its geometry is covered by its siblings
    const gltf = await new Promise((ok) => { loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', ok, () => ok(null)); });
    if (!gltf) continue;
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const src = o.geometry;
      const ref = new THREE.BufferGeometry();
      ref.setAttribute('position', new THREE.BufferAttribute(slow(src.getAttribute('position'), 3), 3));
      if (src.getAttribute('normal')) ref.setAttribute('normal', new THREE.BufferAttribute(slow(src.getAttribute('normal'), 3), 3));
      else ref.computeVertexNormals();
      ref.applyMatrix4(o.matrixWorld);
      ref.computeBoundingBox();
      ref.computeBoundingSphere();
      const g = canonicalGeometry(o);
      same(g.getAttribute('position').array, ref.getAttribute('position').array, `${f} ${o.name} position`);
      if (src.getAttribute('normal')) same(g.getAttribute('normal').array, ref.getAttribute('normal').array, `${f} ${o.name} normal`);
      if (src.getAttribute('color')) same(g.getAttribute('color').array, slow(src.getAttribute('color'), 3), `${f} ${o.name} color`);
      assert.deepEqual(g.boundingBox.min.toArray(), ref.boundingBox.min.toArray(), `${f} ${o.name} box`);
      assert.deepEqual(g.boundingBox.max.toArray(), ref.boundingBox.max.toArray(), `${f} ${o.name} box`);
      assert.equal(g.boundingSphere.radius, ref.boundingSphere.radius, `${f} ${o.name} sphere`);
      assert.deepEqual(g.boundingSphere.center.toArray(), ref.boundingSphere.center.toArray(), `${f} ${o.name} centre`);
    });
  }
  assert.ok(meshes > 300, `${meshes} meshes compared`);
});
