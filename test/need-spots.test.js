// Version 2 (`polish`): the pens at the default view: the herd does not stand in itself, and a pen's bubble is where a
// player can see it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNeedSpots, underHud } from '../public/js/render/need-spots.js';
import { bodyGap, bodyOf, packBodies, bedSpots, shallowYard, turnAlong, shuffle, ownRoom } from '../public/js/render/herd.js';
import { yardSpots, wanderPose, SPECIES_SCALE, hash32 } from '../public/js/render/animals-view.js';

const toScreen = (x, z) => ({ x: 100 + x * 10, y: 100 + z * 10, visible: x < 100 });

test('a pen\'s bubble: over the animal nearest the middle, clear of the buttons, and it stays there', () => {
  let hud = [];
  const s = createNeedSpots({ toScreen, covered: (x) => hud.some(([a, b]) => x >= a && x <= b) });
  const pen = { id: 'p', cx: 5, cz: 5 };
  const frame = (list) => { s.begin(); for (const [id, x, z, kind = 'ready'] of list) s.add(pen, kind, id, x, z); s.settle(34); };
  frame([['a', 0, 0], ['b', 6, 5], ['c', 9, 9]]);
  assert.ok(s.holds('p', 'ready', 'b') && !s.holds('p', 'ready', 'a'));
  frame([['a', 5, 5], ['b', 8, 5], ['c', 9, 9]]);
  assert.ok(s.holds('p', 'ready', 'b'), 'it does not hop to whoever walks past the middle');
  hud = [[175, 200]];
  frame([['a', 5, 5], ['b', 8, 5], ['c', 9, 9]]);
  assert.ok(s.holds('p', 'ready', 'a'), 'a button covers it: the next one takes it');
  frame([['c', 9, 9]]);
  assert.ok(s.holds('p', 'ready', 'c'), 'the only one left has it, covered or not');
  frame([]);
  assert.ok(!s.holds('p', 'ready', 'c'));
  hud = [];
  frame([['a', 5, 5], ['b', 6, 5, 'hungry']]);
  assert.deepEqual([s.side('p', 'ready'), s.side('p', 'hungry')], [-1, 1], 'two that would touch stand side by side');
  frame([['a', 0, 5], ['b', 9, 5, 'hungry']]);
  assert.deepEqual([s.side('p', 'ready'), s.side('p', 'hungry')], [0, 0]);
});

test('what the buttons cover: the bars along the top and the bottom, the round ones in the upper right', () => {
  const rect = { left: 0, top: 0, width: 390, height: 844 }; const ins = { top: 150, right: 60, bottom: 90, left: 0 };
  assert.ok(underHud(200, 160, ins, rect) && underHud(200, 800, ins, rect) && underHud(350, 300, ins, rect));
  assert.ok(!underHud(200, 300, ins, rect) && !underHud(350, 600, ins, rect) && !underHud(200, 300, null, rect));
});

test('a full pen of a grown farm: over a minute, hardly anybody stands inside a neighbour, at 24 frames a second and at 8', () => {
  const unit = (h) => (h >>> 0) / 4294967296;
  // [species, yard, animals, model width x length, speed, the most pairs at a time (before: sheep 0.2-0.5, cows 1.0-2.8)]
  const pens = [['sheep', [-5.5, -3.4, 5.5, 5.5], 24, [0.62, 1.42], 0.5, 0.05], ['cow', [-5.5, -1.5, 5.5, 4.6], 17, [0.68, 2.37], 0.45, 0.9]];
  for (const [def, rect, n, size, speed, most] of pens) for (const fps of [24, 8]) {
    const [w, l] = size.map((v) => v * (SPECIES_SCALE[def] || 1));
    const spots = yardSpots(rect, n); const bodies = Array.from({ length: n }, () => bodyOf(0, 0, 0, w, l));
    const beds = bedSpots(rect.map((v, i) => v + (i < 2 ? 0.1 : -0.1)), bodies, (i, salt) => unit(hash32(`${def}.${i}`, salt)));
    const radius = Math.min(3, Math.min(rect[2] - rect[0], rect[3] - rect[1]) * 0.45);
    const room = ownRoom(rect, bodies, radius);
    assert.ok(room > 0.12 && room < 0.6, `${def}: a place of its own, and still a walk (${room.toFixed(2)})`);
    const A = beds.map((b, i) => ({ id: `${def}.${i}`, x: 0, z: 0, px: 0, pz: 0, face: 0 }));
    let pairs = 0; let looks = 0; let walked = 0; const dt = 1 / fps;
    for (let q = 0; q < 60 * fps; q++) {
      const list = A.map((a, i) => {
        let p = wanderPose(a.id, 1_790_000_000_000 + q * 1000 * dt, spots[i], rect, { radius, speed });
        if (shallowYard(rect, l / 2)) p = turnAlong(p, spots[i], rect);
        a.p = shuffle(p, beds[i], room);
        const keep = q ? 1 - dt * 1.5 : 0;
        return bodyOf(a.p.x + a.px * keep, a.p.z + a.pz * keep, a.p.face, w, l);
      });
      packBodies(list, [{ x: 0.6, z: 0.6, r: 0.95 }], rect, { rounds: q ? Math.max(2, Math.min(8, Math.ceil(dt * 90))) : 12, gap: 1.35 });
      list.forEach((e, i) => {
        const a = A[i]; a.px = e.x - a.p.x; a.pz = e.z - a.p.z;
        const dx = e.x - a.x; const dz = e.z - a.z; const d = Math.hypot(dx, dz); const go = q && d > 1.5 * dt ? (1.5 * dt) / d : 1;
        a.x += dx * go; a.z += dz * go; if (q) walked += d * go;
        a.face = q ? a.face + (((((e.face - a.face) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * Math.min(1, dt * 6) : e.face;
      });
      if (q > 2 * fps && q % 4 === 0) {
        looks++;
        const B = A.map((a) => bodyOf(a.x, a.z, a.face, w, l));
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (bodyGap(B[i], B[j]) < -0.06) pairs++;
      }
    }
    assert.ok(pairs / looks <= most, `${def} at ${fps}/s: ${(pairs / looks).toFixed(2)} pairs inside each other at a time (<= ${most})`);
    assert.ok(walked / n / 60 > 0.08, `${def}: they still walk (${(walked / n / 60).toFixed(2)} m/s)`);
  }
});
