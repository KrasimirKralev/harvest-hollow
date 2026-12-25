// Version 2 (life lane), glitches 7 and 8: the animals of a pen keep out of each other, each has its own place to sleep,
// and nobody jumps. Pure parts (render/herd.js) on the yards of the real models.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyGap, bodyOf, packBodies, bedSpots, shallowYard, turnAlong, lieDrop, lieOf, LIE_GLSL } from '../public/js/render/herd.js';
import { yardSpots, wanderPose, SPECIES_SCALE, hash32 } from '../public/js/render/animals-view.js';

const unit = (h) => (h >>> 0) / 4294967296;
const T0 = 1_790_000_000_000;
// [yard metres, animals of a full pen, model width x length], as the manifest has them
const PENS = {
  pig: [[7, 2.6], 8, [0.61, 1.81]], cow: [[7, 2.1], 5, [0.68, 2.37]], sheep: [[7, 4.9], 12, [0.62, 1.42]],
  goat: [[7, 4.9], 6, [0.29, 1.2]], horse: [[7, 2], 2, [0.51, 2.06]],
};
const sizeOf = (def) => PENS[def][2].map((v) => v * (SPECIES_SCALE[def] || 1));

test('a full pig pen: hardly a pig stands inside another, whatever the moment (glitch 7)', () => {
  const [yard, n] = PENS.pig; const rect = [0, 0, ...yard]; const [w, l] = sizeOf('pig');
  const spots = yardSpots(rect, n); const avoid = [{ x: 0.5, z: 1.9, r: 0.7 }];
  assert.ok(shallowYard(rect, l / 2), 'a pig pen is too shallow to walk across');
  let deep = 0; let moments = 0; let half = 0;
  for (let q = 0; q < 400; q++) {
    const t = T0 + q * 7919;
    const list = spots.map((s, i) => {
      const p = turnAlong(wanderPose(`pig${q % 9}.${i}`, t, s, rect, { radius: 1.17, speed: 0.5 }), s, rect);
      return bodyOf(p.x, p.z, p.face, w, l);
    });
    packBodies(list, avoid, rect);
    moments++;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const g = bodyGap(list[i], list[j]);
      if (g < -0.05) deep++;
      if (g < -w / 2) half++;
    }
    for (const b of list) assert.ok(b.x > 0 && b.x < yard[0] && b.z > 0 && b.z < yard[1], 'in the yard');
  }
  assert.ok(deep / moments < 0.4, `pairs more than 5 cm inside each other: ${(deep / moments).toFixed(2)} at a time (V1: 4.4)`);
  assert.ok(half / moments < 0.05, `pairs half a pig inside each other: ${(half / moments).toFixed(3)} at a time`);
});

test('beds: every animal of a full pen has its own, inside the fence, on both screens the same (glitch 8)', () => {
  for (const [def, [yard, full]] of Object.entries(PENS)) for (let n = 1; n <= full; n++) {
    const rect = [3, 5, 3 + yard[0], 5 + yard[1]]; const [w, l] = sizeOf(def);
    const rnd = (i, salt) => unit(hash32(`${def}.${n}.${i}`, salt));
    const bodies = Array.from({ length: n }, () => bodyOf(0, 0, 0, w, l));
    const beds = bedSpots(rect, bodies, rnd);
    assert.equal(beds.length, n);
    assert.deepEqual(beds, bedSpots(rect, bodies, rnd), 'the same on every screen');
    const list = beds.map((b) => bodyOf(b.x, b.z, b.face, w, l));
    packBodies(list, [], rect);
    for (let i = 0; i < n; i++) {
      assert.ok(list[i].x > rect[0] && list[i].x < rect[2] && list[i].z > rect[1] && list[i].z < rect[3], `${def} ${i} sleeps in its yard`);
      for (let j = i + 1; j < n; j++) assert.ok(bodyGap(list[i], list[j]) > -0.02, `${n} x ${def}: ${i} and ${j} do not lie on each other (${bodyGap(list[i], list[j]).toFixed(2)})`);
    }
  }
  assert.deepEqual(bedSpots([0, 0, 5, 5], []), []);
});

test('two bodies: side by side, nose to tail, across each other', () => {
  const a = bodyOf(0, 0, 0, 0.6, 2);
  assert.ok(Math.abs(bodyGap(a, bodyOf(1, 0, 0, 0.6, 2)) - 0.4) < 1e-9, 'side by side: the width counts');
  assert.ok(bodyGap(a, bodyOf(0, 1.5, 0, 0.6, 2)) < 0 && bodyGap(a, bodyOf(0, 2.1, 0, 0.6, 2)) > 0, 'nose to tail: the length counts');
  const l = [bodyOf(0, 0, 0, 0.6, 2), bodyOf(0, 0, Math.PI / 2, 0.6, 2)];
  packBodies(l, [], null, { rounds: 20 });
  assert.ok(bodyGap(...l) > -0.01, 'one on top of the other comes apart');
  const free = packBodies([{ ...bodyOf(4.1, 4, 0, 0.3, 1), free: true }], [{ x: 4, z: 4, r: 1 }]);
  assert.ok(Math.abs(free[0].x - 4.1) < 1e-9, 'a climbing goat may stand on the rock');
  const shy = packBodies([bodyOf(4.1, 4, 0, 0.3, 1)], [{ x: 4, z: 4, r: 1 }]);
  assert.ok(Math.hypot(shy[0].x - 4, shy[0].z - 4) > 1.1, 'the others stay off it');
});

test('lying down: the belly comes to the ground, and the shader branch costs a standing animal nothing', () => {
  for (const def of ['cow', 'bison', 'pig', 'sheep', 'goat', 'horse', 'alpaca']) {
    assert.ok(lieDrop(lieOf(def), 1) > 0.2 && lieDrop(lieOf(def), 0) === 0, def);
    assert.equal(lieOf(def).length, 3);
    assert.equal(lieOf(def, true), lieOf(def), 'its baby is the same model, smaller');
  }
  assert.equal(lieDrop(lieOf('rabbit'), 1), 0, 'a rabbit is modelled sitting');
  assert.ok(lieDrop(lieOf('chicken', true), 1) < lieDrop(lieOf('chicken'), 1) / 2, 'a chick is a model of its own');
  assert.match(LIE_GLSL, /^\s*if \( iLie\.x > 0\.0 \)/);
});
