// Version 2 (R8): snowfall. World-anchored flakes in ONE instanced draw, moved on the GPU (they were CPU particles, a
// few dozen specks over 70 m that nobody saw). Three layers give it depth: seven in ten flakes are small and far (a 64 m
// box round the view's target), two in ten fall through the middle (40 m), one in ten passes close to the camera (20 m):
// bigger and faster. White on white is invisible, so by day every flake carries a soft grey-blue halo:
// the white heart shows on roofs and earth, the halo on the snow. At night all are pale moonlight.
// A flake is never larger than NEAR_PX nor smaller than FAR_PX on the screen: big soft discs in front of the farm looked
// like dust on the lens, and far flakes under a pixel flickered. The wind leans them all and comes in slow gusts.
//
//   createSnowfall({ layer, uTime, uNight }) -> snow
//     snow.set(intensity, { strength, near, wind, cssH, motion, show })   0..1; 0 hides the draw; show 0..1 fades the flakes that fall
//     snow.focus(x, z)      the view's target
//     snow.setShare(k)      the tier's share of the flakes (0..1)
//     snow.mesh             for the shader warm-up
//   flakeCount(intensity, strength, share, motion) -> n   pure (tested)
import * as THREE from 'three';

export const SNOWFALL = Object.freeze({ max: 2200, nearShare: 0.07, midShare: 0.24, nearPx: 8.5, midPx: 7.5, farPx: 3.4, box: 64, height: 15 });

/** How many flakes fall: a light snow about half of a heavy one; fewer under Reduced motion, none under Still. */
export function flakeCount(intensity, strength = 1, share = 1, motion = 'full') {
  if (motion === 'still' || !(intensity > 0)) return 0;
  const k = Math.min(1, intensity) * (0.45 + 0.55 * Math.max(0, Math.min(1, strength))) * Math.max(0, Math.min(1, share));
  return Math.round(SNOWFALL.max * k * (motion === 'reduced' ? 0.45 : 1));
}

const S = SNOWFALL;
const VS = /* glsl */`
uniform float uTime; uniform vec3 uFocus; uniform vec3 uNear; uniform vec2 uSlant; uniform float uCssH; uniform float uShow;
attribute vec4 aSeed;
varying vec2 vQ; varying float vA; varying vec2 vKind;
void main() {
  bool near = aSeed.w < ${S.nearShare.toFixed(2)};
  bool mid = ! near && aSeed.w < ${(S.nearShare + S.midShare).toFixed(2)};
  float box = near ? 20.0 : mid ? 40.0 : ${S.box.toFixed(1)};
  float h = near ? 18.0 : ${S.height.toFixed(1)};
  vec3 c = near ? uNear : uFocus;
  float y0 = near ? c.y - 9.0 : -0.2;
  float r = fract( aSeed.w * 37.7 );
  float fall = mod( aSeed.y * h - uTime * ( near ? 2.6 : ( mid ? 1.7 : 1.25 ) + 0.6 * r ), h );
  // each flake rocks on its own slow swing; the wind leans them all the same way and comes in gusts that cross the farm
  float ph = aSeed.x * 40.0 + aSeed.z * 17.0;
  vec2 rock = vec2( sin( uTime * ( 0.7 + 0.5 * r ) + ph ), cos( uTime * ( 0.55 + 0.4 * r ) + ph * 1.7 ) ) * 0.5;
  float gust = sin( uTime * 0.42 + dot( aSeed.xz, vec2( 2.6, 1.9 ) ) ) + 0.5 * sin( uTime * 0.97 + aSeed.x * 4.0 );
  vec2 at = aSeed.xz * box - uSlant * ( fall * 3.4 - gust * 7.0 ) + rock;
  vec3 p = vec3( c.x + ( fract( ( at.x - c.x ) / box ) - 0.5 ) * box, y0 + fall, c.z + ( fract( ( at.y - c.z ) / box ) - 0.5 ) * box );
  vec4 mv = viewMatrix * vec4( p, 1.0 );
  float pxPerM = projectionMatrix[ 1 ][ 1 ] * uCssH * 0.5 / max( 0.5, -mv.z );
  float px = near ? clamp( ( 0.1 + 0.07 * r ) * pxPerM, 5.5, ${S.nearPx.toFixed(1)} )
    : mid ? clamp( ( 0.2 + 0.08 * r ) * pxPerM, 5.0, ${S.midPx.toFixed(1)} ) : clamp( ( 0.11 + 0.07 * r ) * pxPerM, ${S.farPx.toFixed(1)}, 5.0 );
  mv.xy += position.xy * px / pxPerM;
  gl_Position = projectionMatrix * mv;
  vQ = position.xy * 2.0;
  vKind = vec2( near ? 1.0 : mid ? 0.6 : 0.0, ph );
  // fade in from the cloud and out at the ground (and at the box's sides: no flake pops)
  vec2 e = abs( p.xz - c.xz ) / ( box * 0.5 );
  vA = uShow * ( near ? 0.86 : 0.95 ) * smoothstep( 0.0, 1.4, h - fall ) * ( near ? smoothstep( 0.0, 2.0, fall ) : smoothstep( 0.1, 0.7, fall ) ) * smoothstep( 1.0, 0.88, max( e.x, e.y ) );
}`;
// (display colours: this draw skips the tone mapping)
const FS = /* glsl */`
uniform float uNight;
varying vec2 vQ; varying float vA; varying vec2 vKind;
void main() {
  float d = length( vQ );
  if ( d > 1.0 ) discard;
  // a clump of crystals, not a bead: the larger flakes have an uneven edge
  float d1 = d * ( 1.0 + vKind.x * 0.13 * sin( atan( vQ.y, vQ.x ) * 5.0 + vKind.y ) );
  float heart = 1.0 - smoothstep( mix( 0.4, 0.5, vKind.x ), mix( 0.62, 0.66, vKind.x ), d1 );
  float halo = 1.0 - smoothstep( 0.55, 1.0, d );
  vec3 rim = mix( vec3( 0.44, 0.55, 0.75 ), vec3( 0.55, 0.66, 0.95 ), uNight );
  vec3 col = mix( rim, mix( vec3( 1.0 ), vec3( 0.9, 0.94, 1.0 ), uNight ), heart );
  gl_FragColor = vec4( col, vA * max( heart, halo * mix( 0.62, 0.25, uNight ) ) );
}`;

export function createSnowfall({ layer, uTime, uNight = { value: 0 } }) {
  const U = { uTime, uNight, uFocus: { value: new THREE.Vector3(64, 0, 64) }, uNear: { value: new THREE.Vector3(64, 20, 64) },
    uSlant: { value: new THREE.Vector2(0.12, 0.05) }, uCssH: { value: 800 }, uShow: { value: 1 } };
  let mesh = null;
  let share = 1;
  let last = [0, 1, 'full'];
  function build() {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    // the golden-ratio sequences spread the flakes evenly in any count (random seeds clumped)
    const seed = new Float32Array(SNOWFALL.max * 4);
    const G = [0.8191725134, 0.6710436067, 0.5497004779, 0.6180339887];
    for (let i = 0; i < SNOWFALL.max; i++) for (let k = 0; k < 4; k++) seed[i * 4 + k] = (0.37 + (i + 1) * G[k]) % 1;
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false }));
    mesh.name = 'snowfall';
    mesh.frustumCulled = false;
    mesh.renderOrder = 13;
    mesh.visible = false;
    layer.add(mesh);
  }
  function apply() {
    const n = flakeCount(last[0], last[1], share, last[2]);
    if (n > 0 && !mesh) build();
    if (mesh) { mesh.visible = n > 0 && U.uShow.value > 0; mesh.geometry.instanceCount = n; }
  }
  return {
    set(intensity, { strength = 1, near = null, wind = null, cssH = 0, motion = 'full', show = 1 } = {}) {
      if (near) U.uNear.value.copy(near);
      if (wind) U.uSlant.value.set(wind.x, wind.z);
      if (cssH > 0) U.uCssH.value = cssH;
      U.uShow.value = show;
      last = [intensity, strength, motion];
      apply();
    },
    focus(x, z) { U.uFocus.value.set(x, 0, z); },
    setShare(k) { share = k; apply(); },
    get mesh() { if (!mesh) build(); return mesh; },
    get count() { return mesh && mesh.visible ? mesh.geometry.instanceCount : 0; },
  };
}
