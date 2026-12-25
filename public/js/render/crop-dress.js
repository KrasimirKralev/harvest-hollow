// Fuller crops and one ripe sign that reads at every distance (v2, R5). Owned by the v2 `builds` lane.
//
//   dressCrop(key, geometry) -> geometry      pure (tested): the shape a crop's batch really draws, made once at load:
//        thin crops (cereals, sugarcane, pepper: stages 1-3) get a second, turned and slightly smaller copy, so a plot is a
//        full stand and not a few straws; leaves that hung over the neighbours' plots (corn: 3.5 m wide on a 2 m plot) are
//        drawn in to its own; low crops stand a little taller. A far twin (`:far`) gets as many turned copies as its full
//        model's mass asks for (FAR), and ripe red ones their fruit. The model's own geometry is never changed.
//   addRipeSign(material)     the ripe crop's look on the GPU, keyed on its instance colour (objects-view.js READY*, r > b):
//        it breathes (4 % near, up to 8 % far away), its tips are warmer and lit from within, a warm edge light grows with
//        the distance, and every 5 s a soft light runs across the ripe field. No extra draw call, no extra object.
//        A crop that will win a ribbon (its colour's alpha, prize-sign.js PRIZE) has a light of its own, blue or gold.
//   The bed under it: soil-look.js.
import { BufferAttribute, BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { addShaderPatch } from './models.js';
import { WORLD } from './world-uniforms.js';

/** Crops whose model is thin at the stages 1-3 (measured from above: they cover under half of their plot). */
export const THIN = new Set(['wheat', 'oats', 'rice', 'sugarcane', 'pepper']);
export const DRESS = Object.freeze({ turn: 1.72, small: 0.92, low: 0.9, taller: 1.14, wide: 1.06, free: 0.72, tall: 1.3 });
/** How many turned copies of a crop's FAR twin stand on a plot: [growing (stage 2), ripe (3)]. One twin (4 plants, 60-240
 *  triangles) left some crops a third of the full model: the ripe bed seemed to vanish when the view went out. With these
 *  each covers about what its full model does, for fewer triangles than that one (test/v2-world-fix.test.js). */
export const FAR = Object.freeze({
  wheat: [6, 6], oats: [5, 4], sugarcane: [2, 4], pepper: [1, 3], cumin: [2, 3], paprika: [1, 2], potato: [1, 2], onion: [1, 2],
  carrot: [1, 2], strawberry: [1, 2], tomato: [1, 2], chili: [1, 2], rose: [1, 2],
});
/** Ripe crops whose far twin has (next to) no fruit: its colours (linear) and how high it hangs (m, before `taller`). */
const FAR_FRUIT = Object.freeze({ 'pepper:3': [0.72, [0.75, 0.05, 0.03], [0.89, 0.4, 0.02]], 'paprika:3': [0.8, [0.65, 0.02, 0.02]], 'chili:3': [0.56, [0.72, 0.03, 0.01]], 'tomato:3': [1.02, [0.81, 0.06, 0.04]] });
/** Crops with no far twin worth it: as many copies as they need would cost what the full model costs. */
export const FULL_FAR = new Set(['crop:corn:2', 'crop:corn:3', 'crop:lavender:3']);
/** Four plants stand on the corners of a square: a copy turns into the gaps, the first one also into the bare middle.
 *  [turn, width, height] */
const FAR_COPY = [[0, 1, 1], [0.785, 0.66, 1.02], [0.4, 0.98, 0.94], [1.18, 0.84, 1.04], [0.2, 0.5, 0.98], [0.98, 1, 0.9]];

/** Ten eight-sided fruits over the plot, with the attributes of `like`, to merge with it. */
function fruits(like, [y, ...colours]) {
  const N = 10; const R = 0.125; const g = new BufferGeometry();
  for (const [k, a] of Object.entries(like.attributes)) g.setAttribute(k, new BufferAttribute(new a.array.constructor(N * 6 * a.itemSize), a.itemSize, a.normalized));
  const at = g.getAttribute('position'); const n = g.getAttribute('normal'); const col = g.getAttribute('color'); const sway = g.getAttribute('sway');
  const idx = [];
  for (let f = 0; f < N; f++) {
    const r = 0.22 + 0.6 * Math.sqrt((f + 0.5) / N); const c = colours[f % colours.length];
    for (let i = 0; i < 6; i++) {
      const axis = i >> 1; const s = i & 1 ? -1 : 1; const v = f * 6 + i;
      at?.setXYZ(v, Math.cos(f * 2.4) * r + (axis === 0 ? s * R : 0), y + (axis === 1 ? s * R * 1.15 : 0), Math.sin(f * 2.4) * r + (axis === 2 ? s * R : 0));
      n?.setXYZ(v, axis === 0 ? s : 0, axis === 1 ? s : 0, axis === 2 ? s : 0);
      col?.setXYZ(v, ...c);
      sway?.setX(v, 0.5);
    }
    for (let i = 0; i < 8; i++) { const [a, b, c2] = [i & 1, 2 + ((i >> 1) & 1), 4 + ((i >> 2) & 1)]; const odd = ((i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1)) & 1; idx.push(f * 6 + a, f * 6 + (odd ? c2 : b), f * 6 + (odd ? b : c2)); }
  }
  g.setIndex(new BufferAttribute(new like.index.array.constructor(idx), 1));
  return g;
}

export function dressCrop(key, geo) {
  const m = /^crop:([a-z_]+):([0-3])(:far)?$/.exec(key);
  if (!m || !geo) return geo;
  const stage = Number(m[2]);
  geo.computeBoundingBox();
  const b = geo.boundingBox;
  const thin = THIN.has(m[1]) && stage >= 1;
  const away = m[3] && stage >= 2 ? FAR[m[1]] : null;
  const copies = away ? away[stage - 2] : thin ? 2 : 1;
  const out = Math.max(-b.min.x, b.max.x, -b.min.z, b.max.z);
  const taller = stage >= 2 && b.max.y < DRESS.tall && !thin ? DRESS.taller : 1;
  if (copies < 2 && taller === 1 && out <= DRESS.wide) return geo;
  const one = (g, turn, xz, y) => {
    const c = g.clone();
    if (turn) c.rotateY(turn);
    const p = c.getAttribute('position');
    let reach = 0;                                   // of this copy as it stands: a turned square is wider
    for (let i = 0; i < p.count; i++) reach = Math.max(reach, Math.abs(p.getX(i)), Math.abs(p.getZ(i)));
    // past `free` metres from the middle a leaf is drawn in, so the widest tip ends at `wide`
    const k = reach * xz > DRESS.wide ? (DRESS.wide - DRESS.free) / (reach * xz - DRESS.free) : 1;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i) * xz; let z = p.getZ(i) * xz;
      if (k < 1) { const r = Math.max(Math.abs(x), Math.abs(z)); if (r > DRESS.free) { const f = (DRESS.free + (r - DRESS.free) * k) / r; x *= f; z *= f; } }
      p.setXYZ(i, x, p.getY(i) * y, z);
    }
    return c;
  };
  const a = one(geo, 0, 1, taller);
  const more = [];
  for (let i = 1; i < copies; i++) more.push(away ? one(geo, FAR_COPY[i][0], FAR_COPY[i][1], taller * FAR_COPY[i][2]) : one(geo, DRESS.turn, DRESS.small, DRESS.low));
  const fruit = m[3] && geo.index && FAR_FRUIT[`${m[1]}:${m[2]}`];
  if (fruit) more.push(fruits(geo, [fruit[0] * taller, ...fruit.slice(1)]));
  const g = more.length ? mergeGeometries([a, ...more]) || a : a;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export function addRipeSign(material) {
  return addShaderPatch(material, 'hh-ripe', (shader) => {
    shader.uniforms.uRipeTime = WORLD.uTime;
    shader.uniforms.uRipeNight = WORLD.uNight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uRipeTime;\nvarying vec3 hhRipeV;\nvarying vec2 hhPrize;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        hhRipeV = vec3( 0.0 );
        hhPrize = vec2( 0.0 );
        #if defined( USE_BATCHING ) && defined( USE_BATCHING_COLOR )
        {
          vec4 hhBc = getBatchingColor( getIndirectIndex( gl_DrawID ) );
          if ( hhBc.r - hhBc.b > 0.02 ) {
            vec3 hhAt = batchingMatrix[ 3 ].xyz;
            float hhPh = dot( hhAt.xz, vec2( 0.37, 0.23 ) );
            float hhAway = smoothstep( 32.0, 100.0, distance( hhAt, cameraPosition ) );
            float hhTip = smoothstep( 0.1, 0.75, transformed.y );
            transformed *= 1.0 + mix( 0.04, 0.08, hhAway ) * ( 0.5 + 0.5 * sin( uRipeTime * 6.2832 + hhPh ) );
            // a soft light runs over the ripe plots, one crossing every 5 s
            float hhT = fract( uRipeTime * 0.2 - ( hhAt.x + hhAt.z * 0.6 ) * 0.016 );
            float hhRun = smoothstep( 0.0, 0.05, hhT ) * ( 1.0 - smoothstep( 0.05, 0.17, hhT ) );
            // a prized crop (alpha 2 = a blue ribbon, 3 = the golden soil's): a light of that colour runs over it, up and across
            if ( hhBc.a > 1.5 ) {
              float hhP = fract( uRipeTime * 0.42 - ( transformed.x * 0.5 + transformed.y * 0.35 + transformed.z * 0.3 ) * 0.42 + hhPh );
              hhPrize = vec2( smoothstep( 0.0, 0.08, hhP ) * ( 1.0 - smoothstep( 0.08, 0.26, hhP ) ) + 0.08, step( 2.5, hhBc.a ) );
            }
            hhRipeV = vec3( hhTip, 0.35 + 0.65 * hhAway, hhRun * ( 0.3 + 0.7 * hhTip ) );
          }
        }
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRipeNight;\nvarying vec3 hhRipeV;\nvarying vec2 hhPrize;')
      .replace('#include <opaque_fragment>', `if ( hhRipeV.y > 0.0 ) {
          float hhRim = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );
          outgoingLight += diffuseColor.rgb * vec3( 1.0, 0.8, 0.42 ) * ( hhRipeV.x * 0.3 * ( 0.6 + 0.4 * hhRipeV.y ) );
          // v2 ('polish'): blue moonlight takes the red out of a ripe crop; a little of its own colour comes back
          outgoingLight += diffuseColor.rgb * vec3( 0.26, 0.2, 0.1 ) * uRipeNight;
          float hhLit = 1.0 - 0.6 * uRipeNight;
          outgoingLight += vec3( 1.0, 0.74, 0.3 ) * ( hhRim * hhRim * hhRipeV.x * hhRipeV.y * 0.2 * hhLit );
          outgoingLight += mix( vec3( 0.5, 0.72, 1.0 ), vec3( 1.0, 0.7, 0.2 ), hhPrize.y ) * ( hhPrize.x * 0.36 * ( 1.0 - 0.35 * uRipeNight ) );
          outgoingLight += ( diffuseColor.rgb * 0.8 + vec3( 0.16, 0.115, 0.04 ) ) * ( hhRipeV.z * hhLit );
        }
        #include <opaque_fragment>`);
  }, 'v4');
}
