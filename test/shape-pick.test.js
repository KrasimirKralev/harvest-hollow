// Version 2 (`polish`): a tap sees past a roof's corner (render/shape-pick.js, picking.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { defOf } from '../shared/content/index.js';
import { createPicker } from '../public/js/render/picking.js';
import { rayGeometry, toLocal, shapePicked } from '../public/js/render/shape-pick.js';

// the phone's camera over the Barn at (64..72, 60..68), 7 m high; the plot behind it at (61, 61)
const eye = new THREE.Vector3(66 + 58.3 * Math.cos(0.8) * Math.sin(0.8), 58.3 * Math.sin(0.8), 66 + 58.3 * Math.cos(0.8) * Math.cos(0.8));
const barn = { id: 'barn', box: new THREE.Box3(new THREE.Vector3(63, 0, 60), new THREE.Vector3(72, 7.2, 68)) };

test('a plot seen past a roof\'s corner is the plot, not the box of the building before it', () => {
  // a gabled house: its box is full, its corners up there are air
  const geo = new THREE.CylinderGeometry(3.4, 6, 7.2, 4, 1).rotateY(Math.PI / 4).translate(0, 3.6, 0);
  const rec = { x: 67.5, z: 64, yaw: Math.PI / 2, scale: 1 };
  const local = toLocal({ x: 5, z: 3, yaw: Math.PI / 2, scale: 2 }, { x: 5, y: 4, z: 1 }, { x: 0, y: -1, z: 0 });
  assert.ok(Math.abs(local.o.x - 1) < 1e-9 && Math.abs(local.o.z) < 1e-9 && local.o.y === 2 && local.d.y === -0.5, 'the inverse of the instance\'s own turn, scale and place');
  const solid = (id, o, d) => { const l = toLocal(rec, o, d); return rayGeometry(geo, l.o, l.d) !== null; };
  const cam = new THREE.PerspectiveCamera(30, 390 / 844, 1, 400);
  cam.position.copy(eye); cam.lookAt(66, 0, 66); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const objects = { barn: { def: 'barn', x: 32, z: 30 } }; let n = 0;
  for (let x = 27; x < 32; x++) for (let z = 27; z < 34; z++) objects[`p${n++}`] = { def: 'plot', x, z };
  const state = { farm: { objects } };
  const wrong = (opts) => {
    const pick = createPicker(cam, { proxies: () => [barn], ...opts });
    return Object.entries(objects).filter(([id, o]) => o.def === 'plot' && pick(state, new THREE.Vector3(o.x * 2 + 1, 0, o.z * 2 + 1).project(cam)).id !== id);
  };
  const before = wrong({}); const now = wrong({ solid });
  assert.ok(now.length < before.length - 4, `${before.length} plots opened the building, now ${now.length}`);
  for (const [id, o] of now) {
    const way = new THREE.Vector3(o.x * 2 + 1, 0, o.z * 2 + 1).sub(eye);
    assert.ok(solid('barn', eye, way), `${id} (${o.x},${o.z}) really is behind it`);
  }
  // on the roof itself it is still the building, and bare ground beside a roof still counts as the building's box
  const pick = createPicker(cam, { proxies: () => [barn], solid });
  assert.equal(pick(state, new THREE.Vector3(67.5, 5, 64).project(cam)).id, 'barn');
});

test('only big things are asked for their shape: a scarecrow, a lamp and a tree keep their friendly box', () => {
  const asked = (id) => { const d = defOf(id); assert.ok(d, id); return shapePicked(d.kind, d.size); };
  for (const id of ['barn', 'farmhouse', 'bakery', 'mill', 'coop']) assert.ok(asked(id), id);
  for (const id of ['scarecrow', 'lantern', 'apple_tree', 'pine', 'bird_bath', 'mailbox', 'plot']) assert.ok(!asked(id), id);
  // with no answer (null) the box stands, a plot behind it or not
  const cam = new THREE.PerspectiveCamera(30, 390 / 844, 1, 400);
  cam.position.copy(eye); cam.lookAt(66, 0, 66); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const state = { farm: { objects: { crow: { def: 'scarecrow', x: 32, z: 32 }, p: { def: 'plot', x: 31, z: 31 } } } };
  const box = new THREE.Box3(new THREE.Vector3(64.4, 0, 64.4), new THREE.Vector3(65.6, 2.2, 65.6));
  const pick = createPicker(cam, { proxies: () => [{ id: 'crow', box }], solid: () => null });
  assert.equal(pick(state, new THREE.Vector3(65, 1.9, 65).project(cam)).id, 'crow');
});
