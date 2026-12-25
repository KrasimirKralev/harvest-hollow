// Version 2 (R4): the lawn's own short grass, clustered, with a few small flowers (High quality only: renderer.js QUALITY
// `grass`; the medium and low tiers keep the painted lawn and the tufts).
//
// ONE instanced draw of 8 x 8 m patches on a fixed world lattice: every clump has its place for good (nothing wraps or
// pops while the view pans), only the patches in view are drawn, and a patch's clumps are stored in shuffled order, so
// the zoom thins them evenly by drawing fewer. Where grass may grow is a small map composed on the CPU whenever the
// ground map changes (composeGrass): none on plots, roads, buildings, yards, the lane or water. The blades take the
// lawn's own colour under them (the ground shader's lawn, same noise), are lit like the ground (an upward normal, the
// same shadows, lamps, clouds, night grade and colour grade), sway with the wind and part under the cursors.
// Weeds stay weeds: the tufts the Hand pulls (ground.js) stand two to three times as tall, darker, in ones and twos.
//   winter: only dry stems, along fences and walls; autumn: straw tips; spring and summer: daisies, buttercups
//
//   composeGrass(out, { gm, GM, blocked, flat, rims }) -> out    pure (tested): RG8, r = density, g = near a fence or wall
//   createGrass({ layer, noise, lawn }) -> grass
//     grass.setMap(fn)       fn(data) fills the map (ground.js rebuildMap)
//     grass.update(camera, dist)   the patches in view, the share of clumps for this zoom -> true when the draw changed
//     grass.setOn(bool)      grass.stats() -> { on, patches, clumps, tris }
import * as THREE from 'three';
import { WORLD } from './world-uniforms.js';
import { LOOK, LAMPS_PARS, LAMPS_FRAG } from './models.js';
import { gradeUniforms } from './renderer.js';

export const GRASS = Object.freeze({
  patch: 8, side: 16,                 // m per patch, patches per side (16 x 8 = the 128 m world)
  clumps: 330, blades: 5,             // per patch, before the map thins them
  height: 0.33, near: 62, far: 135,    // m: blade height; camera distance (m) of full density, and of none
  flowers: 0.022,
});

/** The grass map from the ground map (`gm`, RGBA8, GM x GM: r footprint shade, g path, b owned, a for sale) and
 *  `blocked(i, j)` per texel; `flat(i, j)` = level ground above water. RG8: r = density 0..255, g = by a fence or a wall. */
export function composeGrass(out, { gm, GM, blocked, flat, rim }) {
  const raw = new Uint8Array(GM * GM);
  for (let j = 0; j < GM; j++) {
    for (let i = 0; i < GM; i++) {
      const k = (j * GM + i) * 4;
      // owned lawn in full, land for sale and the open ring nearly so; nothing on a road, a yard, an apron
      raw[j * GM + i] = gm[k + 1] > 40 || blocked(i, j) || !flat(i, j) ? 0 : gm[k + 2] > 128 ? 255 : 215;
    }
  }
  for (let j = 0; j < GM; j++) {
    for (let i = 0; i < GM; i++) {
      const o = (j * GM + i) * 2;
      let d = raw[j * GM + i];
      if (d) {
        // a texel (0.5 m) beside anything bare stays thin: no blade leans over a bed's edge or a road
        for (let dj = -1; dj <= 1 && d; dj++) for (let di = -1; di <= 1; di++) {
          const x = i + di; const z = j + dj;
          if (x < 0 || z < 0 || x >= GM || z >= GM || !raw[z * GM + x]) { d = di === 0 || dj === 0 ? 0 : Math.min(d, 60); if (!d) break; }
        }
      }
      out[o] = d;
      out[o + 1] = d ? Math.round(255 * Math.max(0, Math.min(1, rim(i, j)))) : 0;
    }
  }
  return out;
}

const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

function patchGeometry() {
  const { patch, clumps, blades } = GRASS;
  const n = clumps * blades * 3;
  const pos = new Float32Array(n * 3);          // x, z of the vertex off its clump (m) and y 0..1 up the blade
  const root = new Float32Array(n * 4);         // the clump's x, z in the patch, two random numbers
  const cells = Math.ceil(Math.sqrt(clumps));
  // jittered cells in a shuffled order: even cover, and any prefix of them is even too
  const order = Array.from({ length: cells * cells }, (_, i) => i).sort((a, b) => hash(a + 0.5) - hash(b + 0.5)).slice(0, clumps);
  let v = 0;
  order.forEach((cell, c) => {
    const cx = ((cell % cells) + 0.1 + 0.8 * hash(cell * 3 + 1)) * (patch / cells);
    const cz = (Math.floor(cell / cells) + 0.1 + 0.8 * hash(cell * 5 + 2)) * (patch / cells);
    const r1 = hash(c * 7 + 3); const r2 = hash(c * 11 + 4);
    for (let b = 0; b < blades; b++) {
      const a = (b / blades) * 6.283 + r1 * 6.283 + 0.7 * hash(c * 13 + b);
      const r = 0.03 + 0.1 * hash(c * 17 + b * 3);
      const w = 0.062 + 0.03 * hash(c * 19 + b);
      const h = 0.65 + 0.45 * hash(c * 23 + b);
      const lean = 0.1 + 0.14 * hash(c * 29 + b);
      const ca = Math.cos(a); const sa = Math.sin(a);
      const bx = ca * r; const bz = sa * r;
      for (const [x, y, z] of [[bx - sa * w, 0, bz + ca * w], [bx + sa * w, 0, bz - ca * w], [bx + ca * lean, h, bz + sa * lean]]) {
        pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
        root[v * 4] = cx; root[v * 4 + 1] = cz; root[v * 4 + 2] = r1; root[v * 4 + 3] = r2;
        v++;
      }
    }
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRoot', new THREE.BufferAttribute(root, 4));
  return g;
}

const VS_PARS = /* glsl */`
attribute vec4 aRoot;
attribute vec2 aPatch;
uniform sampler2D uGrassMap;
uniform sampler2D uNoise;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWind;
uniform vec4 uCursorA;
uniform vec4 uCursorB;
uniform float uSeason;
uniform float uFade;
uniform float uNight;
uniform vec3 uLawnA;
uniform vec3 uLawnB;
varying vec3 vGrass;
varying float vCloud;
vec2 hhPart( vec4 c, vec2 p ) { vec2 d = p - c.xz; float r = length( d ) + 1e-3; return ( d / r ) * c.w * ( 1.0 - smoothstep( 0.2, 1.8, r ) ) * 0.22; }
`;
const VS_MAIN = /* glsl */`
vec2 hhR = aPatch + aRoot.xy;
vec4 hhM = texture2D( uGrassMap, hhR / 128.0 );
// the lawn's colour here: the ground shader's two greens and tone regions (GROUND_FRAG), same warp, same noise
vec2 hhQ = hhR + ( texture2D( uNoise, hhR * vec2( 0.0066, 0.0071 ) + 0.57 ).ra - 0.5 ) * 18.0;
vec4 hhA = texture2D( uNoise, mat2( 0.891, 0.454, -0.454, 0.891 ) * hhQ / 72.0 );
vec4 hhB = texture2D( uNoise, mat2( 0.485, 0.875, -0.875, 0.485 ) * hhQ / 23.0 + 0.31 );
float hhC = texture2D( uNoise, mat2( -0.276, 0.961, -0.961, -0.276 ) * hhR / 9.0 + 0.13 ).g;      // the lawn's 1.5 m clumps
float hhWinter = step( 2.75, uSeason );
float hhAutumn = smoothstep( 1.5, 2.0, uSeason ) * ( 1.0 - hhWinter );
float hhSpring = 1.0 - smoothstep( 0.4, 0.9, uSeason );
float hhCl = smoothstep( 0.45, 0.66, hhC * 0.7 + hhB.g * 0.3 );                       // clusters: thick here, bare there
float hhD = hhM.r * mix( 0.02 + 0.8 * hhCl, hhM.g * hhM.g * 0.34, hhWinter );
float hhOn = step( aRoot.w, hhD - 0.01 );
float hhH = ${GRASS.height.toFixed(2)} * ( 0.45 + 0.55 * hhCl + 0.3 * aRoot.z ) * mix( 1.0, 1.25, hhWinter ) * uFade * hhOn;
float hhFl = step( 1.0 - ${GRASS.flowers.toFixed(3)} * ( 1.0 + hhSpring ), fract( aRoot.z * 7.31 + aRoot.w * 3.7 ) ) * step( uSeason, 1.5 );
float hhGust = sin( uTime * 1.5708 + dot( hhR, vec2( 0.21, 0.17 ) ) ) * 0.7 + 0.3 * sin( uTime * 3.7 + aRoot.z * 6.0 );
float hhY = position.y;
vec3 transformed = vec3( hhR.x + position.x * hhOn, hhY * hhH, hhR.y + position.z * hhOn );
transformed.xz += ( uWindDir * ( 0.35 + hhGust ) * uWind * 1.5 + ( hhPart( uCursorA, hhR ) + hhPart( uCursorB, hhR ) ) ) * hhY * hhOn;
float hhPatchy = smoothstep( 0.3, 0.7, hhA.r * 0.65 + hhB.g * 0.35 );
vec3 hhLawn = mix( uLawnB, uLawnA, hhPatchy );
float hhPn = smoothstep( 0.18, 0.82, hhB.r * 0.62 + hhA.g * 0.38 );
hhLawn = mix( hhLawn, hhPn < 0.5 ? mix( vec3( 0.063, 0.147, 0.037 ), vec3( 0.189, 0.309, 0.061 ), hhPn * 2.0 ) : mix( vec3( 0.189, 0.309, 0.061 ), vec3( 0.337, 0.352, 0.105 ), hhPn * 2.0 - 1.0 ), 0.42 );
hhLawn = mix( vec3( dot( hhLawn, vec3( 0.3, 0.59, 0.11 ) ) ), hhLawn, 0.86 );
// spring's fresh green, autumn's straw, winter's dry stems (the ground shader's seasons, a step warmer at the tips)
hhLawn = mix( hhLawn, hhLawn * vec3( 1.32, 1.25, 0.9 ) + vec3( 0.012, 0.016, 0.0 ), hhSpring );
hhLawn = mix( hhLawn, hhLawn * vec3( 1.1, 0.98, 0.84 ), hhAutumn );
// tips a touch lighter than the lawn they stand in (more read as grain on a phone), hardly at all by night and from afar
float hhLift = ( 1.0 - 0.75 * uNight ) * mix( 0.6, 1.0, uFade );
vec3 hhTip = hhLawn * ( 1.0 + mix( vec3( 0.15, 0.14, 0.0 ), vec3( 0.32, 0.26, 0.02 ), aRoot.z ) * hhLift );
hhTip = mix( hhTip, vec3( 0.5, 0.36, 0.1 ), hhAutumn * ( 0.3 + 0.5 * step( 0.55, aRoot.z ) ) );
vec3 hhFlower = aRoot.z < 0.45 ? vec3( 0.95, 0.93, 0.85 ) : aRoot.z < 0.8 ? vec3( 0.95, 0.66, 0.08 ) : vec3( 0.9, 0.42, 0.58 );
hhTip = mix( hhTip, hhFlower, hhFl * 0.75 );
vec3 hhBase = mix( hhLawn * 0.86, vec3( 0.5, 0.42, 0.34 ), hhWinter );
hhTip = mix( hhTip, vec3( 0.46, 0.31, 0.14 ), hhWinter );
vGrass = mix( hhBase, hhTip, hhY ) * ( 1.0 + 0.1 * hhGust * hhY );
vCloud = texture2D( uNoise, hhR * 0.0042 + uTime * vec2( 0.0021, 0.0011 ) ).a;
`;
const FS_PARS = /* glsl */`
varying vec3 vGrass;
varying float vCloud;
uniform float uCloudAmt;
uniform float uWet;
uniform float uNight;
uniform float uGold;
`;
// the ground shader's last steps, in its order: clouds, rain, moonlight, Golden Hour
const FS_COLOR = /* glsl */`
{
  vec3 col = vGrass * mix( vec3( 1.0 ), vec3( 0.74, 0.79, 0.88 ), smoothstep( 0.5, 0.72, vCloud ) * uCloudAmt );
  float l = dot( col, vec3( 0.3, 0.59, 0.11 ) );
  col = mix( col, mix( vec3( l ), col, 0.8 ) * 0.7, uWet );
  if ( uNight > 0.0 ) col = mix( col, vec3( dot( col, vec3( 0.3, 0.59, 0.11 ) ) ) * vec3( 0.92, 0.9, 1.12 ), uNight * 0.62 );
  if ( uGold > 0.0 ) col = mix( col, col * vec3( 1.12, 1.05, 0.96 ), uGold * 0.35 );
  diffuseColor.rgb = col;
}
`;

export function createGrass({ layer, noise, lawn, uCloudAmt, shadows = null, shadowKey = () => '' }) {
  const GM = 256;
  const data = new Uint8Array(GM * GM * 2);
  const map = new THREE.DataTexture(data, GM, GM, THREE.RGFormat);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  const { patch, side, clumps, blades } = GRASS;
  const some = new Uint8Array(side * side);           // 1 = grass in this patch, 2 = also by a fence (winter)
  const uFade = { value: 1 };
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uGrassMap: { value: map }, uNoise: { value: noise }, uTime: WORLD.uTime, uWindDir: WORLD.uWindDir, uWind: WORLD.uWind,
      uCursorA: WORLD.uCursorA, uCursorB: WORLD.uCursorB, uSeason: WORLD.uSeason, uFade, uCloudAmt, uWet: WORLD.uWet, uNight: WORLD.uNight, uGold: WORLD.uGold,
      uLawnA: { value: new THREE.Color(lawn.grassLit) }, uLawnB: { value: new THREE.Color(lawn.grassVar) } });
    for (const k of ['uLampPos', 'uLampR', 'uLampColor', 'uLampK']) shader.uniforms[k] = LOOK[k];
    gradeUniforms(shader.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VS_PARS}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );')
      .replace('#include <begin_vertex>', VS_MAIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FS_PARS}\n${LAMPS_PARS}`)
      .replace('#include <color_fragment>', FS_COLOR)
      // both faces of a blade are lit as the lawn is: no flipped normal on the back
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );\nvec3 nonPerturbedNormal = normal;')
      .replace('#include <opaque_fragment>', `${LAMPS_FRAG}\n#include <opaque_fragment>`);
    if (shadows) shadows(shader);
  };
  mat.customProgramCacheKey = () => `hh-grass-v1-${shadowKey()}`;
  const geo = patchGeometry();
  const at = new THREE.InstancedBufferAttribute(new Float32Array(side * side * 2), 2);
  at.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPatch', at);
  geo.instanceCount = 0;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'grass';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.receiveShadow = true;
  mesh.renderOrder = 0.5;                            // before the ground (1): the ground is not shaded under the blades
  mesh.visible = false;
  layer.add(mesh);

  let on = false;
  let listed = '';
  let drawn = 0;
  let share = 1;
  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const box = new THREE.Box3();
  return {
    mesh,
    setMap(fill) {
      fill(data);
      some.fill(0);
      const per = GM / side;
      for (let j = 0; j < GM; j++) {
        for (let i = 0; i < GM; i++) {
          const k = (j * GM + i) * 2;
          if (data[k]) some[Math.floor(j / per) * side + Math.floor(i / per)] |= data[k + 1] > 60 ? 3 : 1;
        }
      }
      map.needsUpdate = true;
      listed = '';
    },
    setOn(v) { on = Boolean(v); if (!on) mesh.visible = false; listed = ''; },
    get on() { return on; },
    /** `dist`: the camera's distance to its target (m). */
    update(camera, dist) {
      if (!on) return false;
      const winter = WORLD.uSeason.value > 2.75;
      const near = Math.max(0, Math.min(1, (GRASS.far - dist) / (GRASS.far - GRASS.near)));
      const fade = Math.min(1, near * 2.2);
      const k = Math.min(1, 0.3 + 0.7 * near) * (winter ? 0.7 : 1);
      const bit = winter ? 2 : 1;
      let n = 0;
      let key = `${bit}`;
      if (fade > 0.02) {
        camera.updateMatrixWorld();
        pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(pv);
        for (let j = 0; j < side; j++) {
          for (let i = 0; i < side; i++) {
            if (!(some[j * side + i] & bit)) continue;
            box.min.set(i * patch - 0.3, 0, j * patch - 0.3);
            box.max.set((i + 1) * patch + 0.3, 0.5, (j + 1) * patch + 0.3);
            if (!frustum.intersectsBox(box)) continue;
            at.array[n * 2] = i * patch; at.array[n * 2 + 1] = j * patch;
            n++;
            key += `,${j * side + i}`;
          }
        }
      }
      // the clumps thin and the blades sink with the zoom, in steps too small to see
      const count = Math.round(clumps * k);
      const changed = key !== listed || count !== share || Math.abs(uFade.value - fade) > 0.004;
      if (key !== listed) { listed = key; at.needsUpdate = true; geo.instanceCount = n; drawn = n; }
      if (count !== share) { share = count; geo.setDrawRange(0, count * blades * 3); }
      uFade.value = fade;
      mesh.visible = n > 0;
      return changed;
    },
    stats() { return { on, patches: mesh.visible ? drawn : 0, clumps: mesh.visible ? drawn * share : 0, tris: mesh.visible ? drawn * share * blades : 0 }; },
  };
}
