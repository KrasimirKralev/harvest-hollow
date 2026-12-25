// Winter's string lights (v2, R9): small round bulbs on a thin wire along every snowy roof's edge, one instanced draw for the whole farm.
// Owned by the v2 `builds` lane.
//
//   bulbsAlong(run, gap) -> [[x, y, z], ...]      pure (tested): points at an even gap along a polyline, a small sag between
//                                                 every eighth pair, the first and last half a gap in from the ends
//   paletteOf(h) -> 'warm' | 'candy'              pure: which string a building hangs (two of three warm white, one mixed)
//   createStringLights(layer) -> { set(list), update(on) -> visible, count, mesh }
//        list = snowcap.js eaves(): [{ key, m: Matrix4, runs }]; by day a bulb is a small glossy bead of its colour (opaque:
//        additive light would vanish on white snow), from dusk it glows with a soft halo and twinkles slowly
import * as THREE from 'three';
import { WORLD } from './world-uniforms.js';

export const BULB = Object.freeze({ gap: 0.72, size: 0.2, sag: 0.07, max: 4096 });
const WARM = [1.0, 0.8, 0.42];
const CANDY = [[1.0, 0.8, 0.42], [1.0, 0.3, 0.24], [1.0, 0.8, 0.42], [0.36, 0.9, 0.46], [1.0, 0.8, 0.42], [0.4, 0.68, 1.0]];

export function bulbsAlong(run, gap = BULB.gap) {
  const seg = []; let L = 0;
  for (let i = 1; i < run.length; i++) { const l = Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1], run[i][2] - run[i - 1][2]); seg.push(l); L += l; }
  const n = Math.floor(L / gap);
  if (n < 2) return [];
  const out = []; const g = L / n;
  let i = 0; let at = 0;
  for (let k = 0; k < n; k++) {
    const d = (k + 0.5) * g;
    while (i < seg.length - 1 && at + seg[i] < d) { at += seg[i]; i++; }
    const t = Math.min(1, Math.max(0, (d - at) / (seg[i] || 1)));
    const a = run[i]; const b = run[i + 1];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - BULB.sag * Math.abs(Math.sin((k + 0.5) * Math.PI / 4)), a[2] + (b[2] - a[2]) * t]);
  }
  return out;
}

export function paletteOf(h) { return h % 3 === 0 ? 'candy' : 'warm'; }

const VERT = /* glsl */`
attribute vec4 aBulb;          // xyz world (metres), w phase 0..1
attribute vec3 aHue;
attribute vec4 aNext;          // the next bulb on the string, w = 1 when there is one
uniform float uTime;
uniform float uNight;
varying vec2 vQ;
varying vec3 vC;
varying float vK;
void main() {
  if ( position.z > 0.5 ) {                             // the wire to the next bulb: x along it 0..1, y across
    vec3 w = mix( aBulb.xyz, aNext.xyz, position.x );
    w.y -= 0.09 * position.x * ( 1.0 - position.x ) * 4.0;
    vec4 a = viewMatrix * vec4( aBulb.xyz, 1.0 ); vec4 b = viewMatrix * vec4( aNext.xyz, 1.0 ); vec4 v = viewMatrix * vec4( w, 1.0 );
    vec2 d = b.xy - a.xy; float l = max( 1e-4, length( d ) );
    v.xy += vec2( -d.y, d.x ) / l * position.y * max( 0.045, -v.z * 0.0009 ) * aNext.w;
    v.z += 0.2;
    gl_Position = projectionMatrix * v;
    vQ = vec2( 0.0 ); vC = vec3( 0.0 ); vK = -1.0;
    return;
  }
  vec4 mv = viewMatrix * vec4( aBulb.xyz, 1.0 );
  vK = uNight * ( 0.86 + 0.14 * sin( uTime * 1.7 + aBulb.w * 43.0 ) );
  // never under ~3 CSS px across, so a far farm still twinkles
  float s = max( ${BULB.size.toFixed(2)}, -mv.z * 0.0022 ) * mix( 1.0, 5.0, uNight );
  mv.xy += position.xy * s;
  mv.z += 0.22;                                        // in front of the snow's lip
  gl_Position = projectionMatrix * mv;
  vQ = position.xy * 2.0 * mix( 1.0, 5.0, uNight );    // 1 = the bulb's own rim, whatever the quad's size
  vC = aHue;
}`;
const FRAG = /* glsl */`
uniform float uNight;
varying vec2 vQ;
varying vec3 vC;
varying float vK;
void main() {
  if ( vK < -0.5 ) { gl_FragColor = vec4( vec3( 0.10, 0.17, 0.12 ) * mix( 0.8, 0.45, uNight ) * 0.8, 0.8 ); return; }
  float r = length( vQ );
  float body = 1.0 - smoothstep( 0.72, 1.0, r );
  float glint = smoothstep( 0.42, 0.1, length( vQ - vec2( -0.28, 0.32 ) ) );
  vec3 day = vC * ( 0.9 - 0.32 * r ) + glint * 0.55;
  vec3 lit = mix( vC, vec3( 1.0, 0.95, 0.82 ), 0.55 * ( 1.0 - smoothstep( 0.0, 0.8, r ) ) );
  float halo = pow( max( 0.0, 1.0 - r / 5.0 ), 3.0 ) * vK * 0.62;
  vec3 c = mix( day, lit, vK ) * body + vC * halo * ( 1.0 - body );
  float a = body;                                      // opaque bead, additive halo (premultiplied)
  if ( a + halo < 0.004 ) discard;
  gl_FragColor = vec4( c, a );
}`;

export function createStringLights(layer) {
  // the wire (three stations, z = 1) and the bulb's quad (z = 0), drawn in this order so the bulb sits on its wire
  const base = new THREE.BufferGeometry();
  base.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -0.5, 1, 0, 0.5, 1, 0.5, -0.5, 1, 0.5, 0.5, 1, 1, -0.5, 1, 1, 0.5, 1, -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  base.setIndex([0, 2, 1, 1, 2, 3, 2, 4, 3, 3, 4, 5, 6, 7, 8, 6, 8, 9]);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uNight: WORLD.uNight, uTime: WORLD.uTime }, vertexShader: VERT, fragmentShader: FRAG,
  });
  let cap = 0; let mesh = null; let n = 0;
  const v = new THREE.Vector3();
  const build = (size) => {
    cap = size;
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.getAttribute('position'));
    geo.setAttribute('aBulb', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    geo.setAttribute('aHue', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
    geo.setAttribute('aNext', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    geo.instanceCount = 0;
    if (mesh) { mesh.geometry.dispose(); mesh.geometry = geo; return; }
    mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'stringLights';
    mesh.frustumCulled = false;
    mesh.renderOrder = 11;
    mesh.visible = false;
    layer.add(mesh);
  };
  build(1024);
  const cache = new WeakMap();                         // runs (one array per model) -> its bulbs in model space
  return {
    get mesh() { return mesh; },
    get count() { return n; },
    set(list) {
      let need = 0;
      const rows = [];
      for (const e of list) {
        let pts = cache.get(e.runs);
        if (!pts) { pts = e.runs.flatMap((r) => { const b = bulbsAlong(r); return b.map((p, i) => [...p, i + 1 < b.length ? 1 : 0]); }); cache.set(e.runs, pts); }
        if (pts.length) { rows.push([e, pts]); need += pts.length; }
      }
      need = Math.min(need, BULB.max);
      if (need > cap) build(Math.min(BULB.max, Math.max(cap * 2, need)));
      const A = mesh.geometry.getAttribute('aBulb'); const C = mesh.geometry.getAttribute('aHue'); const X = mesh.geometry.getAttribute('aNext');
      n = 0;
      for (const [e, pts] of rows) {
        const el = e.m.elements;
        const h = Math.abs(Math.round(el[12] * 7 + el[14] * 13));
        const candy = /farmhouse/.test(e.key) || paletteOf(h) === 'candy';
        for (let i = 0; i < pts.length && n < need; i++, n++) {
          v.set(pts[i][0], pts[i][1], pts[i][2]).applyMatrix4(e.m);
          A.setXYZW(n, v.x, v.y, v.z, ((i * 37 + h) % 101) / 101);
          const q = pts[i][3] ? pts[i + 1] : pts[i];
          v.set(q[0], q[1], q[2]).applyMatrix4(e.m);
          X.setXYZW(n, v.x, v.y, v.z, pts[i][3]);
          const c = candy ? CANDY[i % CANDY.length] : WARM;
          C.setXYZ(n, c[0], c[1], c[2]);
        }
      }
      mesh.geometry.instanceCount = n;
      A.needsUpdate = true; C.needsUpdate = true; X.needsUpdate = true;
    },
    update(on) { mesh.visible = Boolean(on) && n > 0; return mesh.visible; },
  };
}
