// Version 2 (`polish`): animals asleep shut their eyes (render/lids.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { lidOf, EYES } from '../public/js/render/lids.js';

/** Six vertices: on each side the top and the bottom of a pupil, plus a horn and a hoof. */
function head([x, y, z, r]) {
  const g = new THREE.BufferGeometry(); const dark = [0.008, 0.008, 0.008]; const white = [1, 0.98, 0.92];
  const v = [[x, y + r * 0.5, z, dark], [x, y - r * 0.5, z, dark], [-x, y + r * 0.8, z, white], [-x, y - r * 0.5, z, dark], [x, y + r * 3, z, white], [x, 0.02, 0, dark], [x, y, z, [0.48, 0.18, 0.05]]];
  g.setAttribute('position', new THREE.Float32BufferAttribute(v.flatMap((q) => q.slice(0, 3)), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(v.flatMap((q) => q[3]), 3));
  return g;
}

test('only the eyes get a lid, on both sides; the line is the pupil\'s lower rim', () => {
  for (const [key, eye] of Object.entries(EYES)) {
    const l = lidOf(head(eye), `animal:${key}`);
    const sum = (i) => l.getX(i) + l.getY(i) + l.getZ(i);
    assert.ok(sum(0) > 0 && sum(2) > 0, `${key}: the lid`);
    assert.ok(sum(1) > 0 && sum(1) < sum(0) * 0.2 && sum(3) < sum(2) * 0.2, `${key}: the line`);
    assert.deepEqual([sum(4), sum(5), sum(6)], [0, 0, 0], `${key}: a horn, a hoof and the hide stay`);
  }
});

test('a breed and a mod\'s colours have the species\' eyes; a species without eyes gets nothing', () => {
  const g = head(EYES.chicken);
  for (const key of ['animal:chicken', 'animal:chicken:2', 'animal:chicken~x_moon_hen.red']) assert.ok(lidOf(g, key).getX(0) > 0, key);
  assert.equal(lidOf(g, 'animal:sheep').getX(0), 0);
  assert.equal(lidOf(g, '').getX(0), 0);
});
