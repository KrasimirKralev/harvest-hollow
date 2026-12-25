// v2 `polish` lane: the rosette of a prized crop (render/prize-sign.js). Run: node --test test/prize-sign.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { prizeSignGeometry, createPrizeSigns, PRIZE } from '../public/js/render/prize-sign.js';
import { createBatch } from '../public/js/render/instancing.js';

test('the rosette is small and light', () => {
  for (const kind of Object.keys(PRIZE)) {
    const g = prizeSignGeometry(kind);
    const n = (g.getIndex()?.count ?? g.getAttribute('position').count) / 3;
    assert.ok(n < 200, `${kind}: ${n} triangles`);
    g.computeBoundingBox();
    assert.ok(g.boundingBox.max.x - g.boundingBox.min.x < 0.8);
  }
});

test('signs come, change, turn with the camera and go, without a leftover instance', () => {
  const batch = createBatch({ name: 't', material: new THREE.MeshLambertMaterial(), instances: 8, vertices: 1 << 12, colors: true });
  const signs = createPrizeSigns({ batch, color: new THREE.Vector4(1.1, 1.1, 1.06, 1) });
  signs.set('a', 'ribbon', 1, 1, 1);
  signs.set('b', 'soil', 3, 1, 1);
  signs.set('a', 'ribbon', 1, 1.2, 1);
  assert.equal(signs.size, 2);
  assert.equal(batch.count, 2);
  signs.set('a', 'soil', 1, 1, 1);
  assert.equal(batch.count, 2, 'another ribbon is another sign, not a second one');
  signs.face({ x: 10, z: -10 }, { x: 0, z: 0 });
  signs.hide('a', true);
  signs.set('a', null);
  signs.set('b', undefined);
  signs.set('never', null);
  assert.equal(signs.size, 0);
  assert.equal(batch.count, 0);
});
