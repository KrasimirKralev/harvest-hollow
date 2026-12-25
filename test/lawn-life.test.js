// Version 2 (`polish`): the free lawn's flowers, clover, molehills and trodden lines (render/lawn-life.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { lawnPiece, createLawnLife } from '../public/js/render/lawn-life.js';

const all = () => true;

test('a piece of open lawn: the same on every screen, cheap, facing up, soft at its edges, low', () => {
  let tris = 0; let verts = 0;
  for (let i = 0; i < 16; i++) {
    const o = { x0: (i % 4) * 12, z0: (i >> 2) * 12, freeAt: all };
    const g = lawnPiece(o);
    assert.deepEqual(g.idx, lawnPiece(o).idx);
    tris += g.idx.length / 3; verts += g.pos.length / 3;
    assert.equal(g.pos.length / 3, g.col.length / 4);
    for (let k = 0; k < g.idx.length; k += 3) {
      const [a, b, c] = [0, 1, 2].map((q) => g.idx[k + q] * 3);
      const ux = g.pos[b] - g.pos[a]; const uz = g.pos[b + 2] - g.pos[a + 2]; const vx = g.pos[c] - g.pos[a]; const vz = g.pos[c + 2] - g.pos[a + 2];
      assert.ok(uz * vx - ux * vz > -1e-6, 'every face looks up');
    }
    for (let k = 1; k < g.pos.length; k += 3) assert.ok(g.pos[k] > 0 && g.pos[k] <= 0.2, 'nothing stands higher than a molehill');
    assert.ok(g.col.some((v, k) => k % 4 === 3 && v === 0), 'the tints thin out to nothing');
  }
  // (measured: +0.3 ms of GPU time on the emptiest lawn of a grown farm; four pieces are in view at most)
  assert.ok(tris / 16 < 3900 && verts / 16 < 4600, `an empty 24 m square costs ${Math.round(tris / 16)} triangles`);
});

test('it keeps off everything that stands on the farm, and one tile round it', () => {
  // a building on tiles 4-7, free lawn round it
  const freeAt = (x, z) => x >= 0 && z >= 0 && x < 12 && z < 12 && !(x >= 4 && x < 8 && z >= 4 && z < 8);
  let seen = 0;
  for (const season of [0, 1, 2]) {
    const g = lawnPiece({ x0: 0, z0: 0, freeAt, season });
    for (let k = 0; k < g.pos.length / 3; k++) {
      if (g.col[k * 4 + 3] < 0.95) continue;                       // (a tint's vertex; its alpha is 0 where something stands)
      const tx = g.pos[k * 3] / 2; const tz = g.pos[k * 3 + 2] / 2;
      assert.ok(!(tx > 4.1 && tx < 7.9 && tz > 4.1 && tz < 7.9), `a flower inside the building at ${tx.toFixed(1)}, ${tz.toFixed(1)}`);
      seen++;
    }
  }
  assert.ok(seen > 100);
  assert.equal(lawnPiece({ x0: 0, z0: 0, freeAt: () => false }).idx.length > 0 && Math.max(...lawnPiece({ x0: 0, z0: 0, freeAt: () => false }).col.filter((_, k) => k % 4 === 3), 0), 0, 'no free tile: nothing shows');
});

test('one piece a frame, only the pieces that changed, nothing under the snow', () => {
  const layer = new THREE.Group(); let gone = null;
  const L = createLawnLife({ layer, material: new THREE.MeshBasicMaterial(), n: 24, tile: 2 });
  const free = (x, z) => !(gone && x === gone[0] && z === gone[1]);
  L.sync(free);
  let n = 0; while (L.step(1)) n++;
  assert.equal(n, 4, 'a frame each');
  assert.equal(layer.children.length, 4);
  L.sync(free);
  assert.equal(L.step(1), false, 'nothing changed: nothing built');
  gone = [5, 5]; L.sync(free);
  n = 0; while (L.step(1)) n++;
  assert.equal(n, 1, 'one thing placed: one piece');
  assert.equal(L.step(3), false);
  assert.ok(layer.children.every((m) => !m.visible), 'winter');
  n = 0; while (L.step(0)) n++;
  assert.equal(n, 4, 'spring: its own colours');
  assert.ok(layer.children.every((m) => m.visible));
});
