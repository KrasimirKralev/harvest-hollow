// A prized crop shows before it is cut (v2 `polish`; rules: shared/rules/prized.js, golden soil M5). A ripe crop that will
// win a ribbon wears the fair's rosette on a stake: blue = one more unit, gold = the golden soil's, its whole yield once
// more. crop-dress.js lets a light in the same colour run over the crop itself (the crop's instance alpha is the sign).
//   prizeSignGeometry(kind) -> geometry      'ribbon' | 'soil'; origin = the rosette's middle, the stake hangs below it
//   createPrizeSigns({ batch, color }) -> signs     no draw call of its own: they stand in the crops' batch and, with a ripe
//        crop's instance colour, breathe with it and keep their paint at night
//        signs.set(id, kind | null, x, y, z)   signs.hide(id, bool)   signs.face(eye, at)  the rosettes look at the camera
//   PRIZE = { ribbon: 1, soil: 2 }           what the crop's alpha says: 1 + this
import * as THREE from 'three';
import { box, cyl, merge, lin } from './world-kit.js';

export const PRIZE = Object.freeze({ ribbon: 1, soil: 2 });
const COL = Object.freeze({
  ribbon: { outer: '#3A6CC4', inner: '#EEF3FA', tail: '#2C569F' },
  soil: { outer: '#FFB814', inner: '#FFF3CF', tail: '#D98A10' },
});
const STAKE = 0.62;

export function prizeSignGeometry(kind) {
  // (it faces the camera, so mostly away from the sun: its paint is brighter than white paper in the shade)
  const lit = (hex) => lin(hex).map((v) => v * 1.7);
  const c = Object.fromEntries(Object.entries(COL[kind]).map(([k, hex]) => [k, lit(hex)]));
  const flat = Math.PI / 2;                                  // a cylinder's cap turned to +z
  const disc = (r, h, seg, hex, z) => cyl(r, r, h, seg, hex, { rx: flat, z });
  return merge([
    box(0.05, STAKE, 0.05, '#8A5A34', { y: -STAKE, z: -0.03 }),
    box(0.12, 0.36, 0.03, c.tail, { x: -0.1, y: -0.52, rz: -0.22 }),
    box(0.12, 0.36, 0.03, c.tail, { x: 0.1, y: -0.52, rz: 0.22 }),
    disc(0.31, 0.05, 9, c.outer, 0), disc(0.2, 0.05, 10, c.inner, 0.03), disc(0.11, 0.05, 8, c.outer, 0.055),
  ]);
}

export function createPrizeSigns({ batch, color }) {
  const signs = new Map();                                   // plot id -> { h, kind, x, y, z }
  const ready = new Set();
  const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const p = new THREE.Vector3(); const size = new THREE.Vector3(0.82, 0.82, 0.82);
  const e = new THREE.Euler(0, Math.PI / 4, 0, 'YXZ');
  let step = 1;                                              // the way they face, in twelfths of a turn
  const at = (s) => m.compose(p.set(s.x, s.y, s.z), q.setFromEuler(e), size);
  return {
    set(id, kind, x = 0, y = 0, z = 0) {
      const old = signs.get(id);
      if (old && (!kind || old.kind !== kind)) { batch.remove(old.h); signs.delete(id); }
      if (!kind) return;
      const key = `hh:prize:${kind}`;
      if (!ready.has(key)) { batch.define(key, prizeSignGeometry(kind)); ready.add(key); }
      const s = signs.get(id) || { h: undefined, kind };
      Object.assign(s, { x, y, z });
      if (s.h === undefined) { s.h = batch.add(key, at(s), color); signs.set(id, s); } else batch.setMatrix(s.h, at(s));
    },
    hide(id, off) { const s = signs.get(id); if (s) batch.setVisible(s.h, !off); },
    /** They turn with the camera, in steps: a rosette seen edge-on says nothing. */
    face(eye, target) {
      if (!signs.size || !eye || !target) return;
      const n = Math.round((Math.atan2(eye.x - target.x, eye.z - target.z) / Math.PI) * 6);
      if (n === step) return;
      step = n;
      e.set(-0.35, (n * Math.PI) / 6, 0);
      for (const s of signs.values()) batch.setMatrix(s.h, at(s));
    },
    get size() { return signs.size; },
  };
}
