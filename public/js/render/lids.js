// Version 2 (`polish`): animals asleep shut their eyes. The models have no eyelids, so the rigid (resting) ones get them
// from a short list of where each species' eyes sit: the eye takes the colour of a lid, and only the pupil's lower rim
// stays dark, the line where the lids meet (nothing moves: most pupils are cut into the head). A species that is not listed has no eyes to shut (a pig's, a sheep's are not modelled).
//
//   EYES[key] = [x, y, z, r, lid '#hex']  model metres (both sides), key = 'cow' or 'chicken:baby'
//   lidOf(geometry, key) -> Float32BufferAttribute aLid (3): the colour with the eye shut (0: not an eye)
//   LID_GLSL                              vertex work (iLie.x: 0 awake .. 1 asleep)
import * as THREE from 'three';

export const EYES = Object.freeze({
  cow: [0.15, 1.14, 0.96, 0.075, '#8A5230'], horse: [0.085, 1.505, 0.835, 0.06, '#5E3520'], goat: [0.06, 0.78, 0.445, 0.05, '#D8CDB4'],
  chicken: [0.07, 0.52, 0.23, 0.05, '#D98A6E'], 'chicken:baby': [0.055, 0.415, 0.165, 0.03, '#E3B94A'], 'duck:baby': [0.045, 0.33, 0.13, 0.03, '#E3B94A'],
});

/** The attribute for one species' geometry; all zeros when it has no eyes. Pure. */
export function lidOf(geo, key) {
  const pos = geo.getAttribute('position'); const col = geo.getAttribute('color');
  const out = new Float32Array(pos.count * 3);
  // 'animal:chicken:2' (a breed) and 'animal:cow~x.red' (a mod's colours) have their species' eyes, a ':baby' its own
  const [, def, more] = /^(?:animal:)?([a-z_]+)(.*)$/.exec(key || '') || [];
  const eye = EYES[/:baby\b/.test(more || '') ? `${def}:baby` : def];
  if (eye && col) {
    const [ex, ey, ez, r, hex] = eye; const lid = new THREE.Color(hex);
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(Math.abs(pos.getX(i)) - ex, pos.getY(i) - ey, pos.getZ(i) - ez);
      if (d > r) continue;
      const cr = col.getX(i); const cg = col.getY(i); const cb = col.getZ(i);
      const dark = cr < 0.19 && cg < 0.12 && cb < 0.1;
      const white = cr > 0.8 && cg > 0.78 && cb > 0.74;
      if (!dark && !white) continue;
      const k = dark && pos.getY(i) < ey - r * 0.1 ? 0.12 : 1;
      out.set([lid.r * k, lid.g * k, lid.b * k], i * 3);
    }
  }
  return new THREE.Float32BufferAttribute(out, 3);
}

export const LID_GLSL = /* glsl */`
if ( aLid.r > 0.0 ) vColor.rgb = mix( vColor.rgb, aLid, smoothstep( 0.6, 0.95, iLie.x ) );`;
