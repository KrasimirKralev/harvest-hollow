// Roof tiles and gable boards drawn in the shader (v2, R3): no triangles, no texture, no download. Owned by the v2
// `builds` lane.
//
//   surfaced(key, geometry) -> geometry    the same model with one more attribute, `aSurf` = (kind, u cm, v cm, 0), Int16 x 4:
//        kind 1 = a roof slope (over 1.2 m2 in all, not flat, more than a metre up; a decor's 1.7 m, so a bench's back stays a bench), 2 = a big plain upright wall (boards),
//        3 = a pen's floor (home:* models, flat, on the ground), 0 = everything else. u runs along the eave, v up the slope. The arrays of the model are shared, never changed.
//        A slope whose tiles are modelled (hundreds of small triangles), glass and canvas stay as they are.
//   surfKinds(position, normal, index) -> Int16Array      pure (tested)
//   addRoofDetail(material)                staggered round-ended tiles, 0.36 m high: a shadow under every course, a little
//        difference from tile to tile; upright boards on plain gables; trodden patches and straw on a pen's floor. It fades out by the pixel's size: nothing shimmers.
import * as THREE from 'three';
import { addShaderPatch } from './models.js';
import { WORLD } from './world-uniforms.js';

export const ROOF = Object.freeze({ row: 0.36, tile: 0.44, board: 0.3, minArea: 1.2, plain: 0.8, wall: 2.5 });
const SKIP = /(greenhouse|orangery|conservatory|carousel|awning|stand|tent|balloon|marquee|kite|pond|rink)/;

export function surfKinds(P, N, I, { floor = false, high = 1 } = {}) {
  const n = P.length / 3; const out = new Int16Array(n * 4);
  // one group per facing (a sixth of a unit), uprights also per plane: numbers as keys, no strings (it runs while loading)
  const groups = new Map(); const triG = new Array(I.length / 3).fill(null);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3; const b = I[t + 1] * 3; const c = I[t + 2] * 3;
    const ux = P[b] - P[a]; const uy = P[b + 1] - P[a + 1]; const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a]; const vy = P[c + 1] - P[a + 1]; const vz = P[c + 2] - P[a + 2];
    const x = uy * vz - uz * vy; const y = uz * vx - ux * vz; const z = ux * vy - uy * vx;
    const l = Math.sqrt(x * x + y * y + z * z);
    if (l < 1e-6 || y / l < -0.12) continue;
    if (y / l > 0.9985) {
      if (floor && Math.abs(P[a + 1]) < 0.045) for (const i of [a, b, c]) { const o = (i / 3) * 4; out[o] = 3; out[o + 1] = Math.round(P[i] * 100); out[o + 2] = Math.round(P[i + 2] * 100); }
      continue;
    }
    const nx = x / l; const ny = y / l; const nz = z / l; const up = ny < 0.12;
    const d = nx * P[a] + ny * P[a + 1] + nz * P[a + 2];
    const k = (Math.round(nx * 6) + 6) * 169 + (Math.round(ny * 6) + 6) * 13 + Math.round(nz * 6) + 6 + (up ? 2197 * (Math.round(d * 4) + 512) : 0);
    let g = groups.get(k);
    if (!g) { g = { up, nx, ny, nz, area: 0, n: 0, y: 0, kind: 0 }; groups.set(k, g); }
    g.area += l / 2; g.n++; g.y += (l / 2) * P[a + 1];
    triG[t / 3] = g;
  }
  let any = false;
  for (const g of groups.values()) {
    const mean = g.area / g.n;
    if (g.up) { if (g.area > ROOF.wall && mean > ROOF.plain) g.kind = 2; } else if (g.ny > 0.2 && g.area > ROOF.minArea && mean > 0.06 && g.y / g.area > (g.ny > 0.96 ? Math.max(1.8, high) : high)) g.kind = 1;
    if (g.kind) any = true;
  }
  if (!any) return out;
  for (let t = 0; t < triG.length; t++) {
    const g = triG[t];
    if (!g || !g.kind) continue;
    // along = up x normal, upslope = normal x along
    const h = Math.hypot(g.nx, g.nz) || 1; const tx = g.nz / h; const tz = -g.nx / h;
    const bx = g.ny * tz; const by = g.nz * tx - g.nx * tz; const bz = -g.ny * tx;
    for (let m = 0; m < 3; m++) {
      const i = I[t * 3 + m]; const x = P[i * 3]; const y = P[i * 3 + 1]; const z = P[i * 3 + 2];
      if (N && N[i * 3] * g.nx + N[i * 3 + 1] * g.ny + N[i * 3 + 2] * g.nz < 0.6) continue;     // a corner shared with another face
      out[i * 4] = g.kind; out[i * 4 + 1] = Math.round((x * tx + z * tz) * 100); out[i * 4 + 2] = Math.round((x * bx + y * by + z * bz) * 100);
    }
  }
  return out;
}

export function surfaced(key, geo) {
  if (!geo || geo.getAttribute('aSurf')) return geo;
  const P = geo.getAttribute('position');
  const carry = /^(building|home|decor|landmark):/.test(key) && !SKIP.test(key) && geo.getIndex();
  const g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(geo.attributes)) g.setAttribute(k, a);
  g.setIndex(geo.getIndex());
  g.setAttribute('aSurf', new THREE.BufferAttribute(carry ? surfKinds(P.array, geo.getAttribute('normal')?.array, geo.getIndex().array, { floor: key.startsWith('home:'), high: key.startsWith('decor:') ? 1.7 : 1 }) : new Int16Array(P.count * 4), 4));
  g.boundingBox = geo.boundingBox; g.boundingSphere = geo.boundingSphere;
  return g;
}

export function addRoofDetail(material) {
  return addShaderPatch(material, 'hh-roof', (shader) => {
    shader.uniforms.uRoofSeason = WORLD.uSeason;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSurf;\nvarying vec3 hhSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nhhSurf = vec3( aSurf.x, aSurf.yz * 0.01 );');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRoofSeason;\nvarying vec3 hhSurf;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if ( hhSurf.x > 0.99 ) {
          if ( hhSurf.x < 1.5 ) {
            float hhPx = fwidth( hhSurf.z ) + fwidth( hhSurf.y ) * 0.5;
            float hhK = 1.0 - smoothstep( 0.05, 0.17, hhPx );
            if ( hhK > 0.0 ) {
              // round-ended tiles: the course a pixel belongs to depends on the tile's curved lower edge
              float hhV = hhSurf.z / ${ROOF.row.toFixed(2)};
              float hhR = floor( hhV );
              float hhU = hhSurf.y / ${ROOF.tile.toFixed(2)} + 0.5 * mod( hhR, 2.0 );
              float hhC = fract( hhU ) * 2.0 - 1.0;
              float hhE = fract( hhV ) - 0.3 * hhC * hhC;
              if ( hhE < 0.0 ) { hhR -= 1.0; hhU = hhSurf.y / ${ROOF.tile.toFixed(2)} + 0.5 * mod( hhR, 2.0 ); hhC = fract( hhU ) * 2.0 - 1.0; hhE = hhV - hhR - 0.3 * hhC * hhC; }
              float hhVar = fract( sin( dot( vec2( floor( hhU ), hhR ), vec2( 12.99, 78.23 ) ) ) * 4375.85 );
              // light catches the tile's lower lip; the course above drops a soft shadow on its top
              float hhShade = 0.9 + 0.2 * hhVar;
              hhShade *= mix( 1.13, 1.0, smoothstep( 0.0, 0.3, hhE ) );
              hhShade *= mix( 0.66, 1.0, smoothstep( 0.0, 0.34, 1.0 - hhE + 0.3 * ( 1.0 - hhC * hhC ) - 0.3 ) );
              diffuseColor.rgb *= mix( 0.98, hhShade, hhK );
            }
            // winter: what the snow blanket leaves free is frosted, so a dark roof in the shade is no black hole
            if ( uRoofSeason > 2.5 ) {
              float hhF = 0.5 + 0.5 * sin( hhSurf.y * 1.9 + 1.7 * sin( hhSurf.z * 2.3 ) ) * sin( hhSurf.z * 3.1 + 1.1 * sin( hhSurf.y * 1.3 ) );
              diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.6, 0.7, 0.88 ), ( 0.16 + 0.24 * hhF ) * mix( 1.0, 0.4, smoothstep( 0.03, 0.16, dot( diffuseColor.rgb, vec3( 0.3, 0.6, 0.1 ) ) ) ) );
            }
          } else if ( hhSurf.x > 2.5 ) {
            // a pen's floor: trodden and fresh patches, and straw lying about
            vec2 hhP = hhSurf.yz;
            float hhN = 0.5 + 0.25 * ( sin( hhP.x * 1.7 + 1.9 * sin( hhP.y * 1.1 ) ) + sin( hhP.y * 2.1 + 1.6 * sin( hhP.x * 0.9 + 2.0 ) ) );
            diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.86, 0.72, 0.62 ), 0.75 * smoothstep( 0.5, 0.95, hhN ) );
            diffuseColor.rgb *= 0.94 + 0.12 * hhN;
            float hhPx = fwidth( hhP.x ) + fwidth( hhP.y );
            float hhK = 1.0 - smoothstep( 0.07, 0.2, hhPx );
            vec2 hhQ = hhP * 2.3; vec2 hhCell = floor( hhQ );
            float hhVar = fract( sin( dot( hhCell, vec2( 12.99, 78.23 ) ) ) * 4375.85 );
            float hhAng = hhVar * 31.0;
            vec2 hhL = fract( hhQ ) - 0.5;
            hhL = vec2( cos( hhAng ) * hhL.x + sin( hhAng ) * hhL.y, cos( hhAng ) * hhL.y - sin( hhAng ) * hhL.x );
            float hhStraw = step( mix( 0.97, 0.3, smoothstep( 0.45, 0.85, hhN ) ), hhVar ) * smoothstep( 0.4, 0.34, abs( hhL.x ) ) * smoothstep( 0.075, 0.03, abs( hhL.y ) );
            diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.78, 0.58, 0.24 ), hhStraw * hhK * 0.7 );
          } else {
            float hhPx = fwidth( hhSurf.y );
            float hhK = 1.0 - smoothstep( 0.04, 0.13, hhPx );
            float hhB = hhSurf.y / ${ROOF.board.toFixed(2)};
            float hhC = abs( fract( hhB ) * 2.0 - 1.0 );
            float hhVar = fract( sin( floor( hhB ) * 91.7 ) * 4375.85 );
            // a plain dark gable reads as a black hole in the shade: it is lifted a little, then boarded
            float hhLum = dot( diffuseColor.rgb, vec3( 0.3, 0.6, 0.1 ) );
            diffuseColor.rgb *= 1.0 + 0.9 * ( 1.0 - smoothstep( 0.05, 0.3, hhLum ) );
            diffuseColor.rgb *= mix( 1.0, ( 0.93 + 0.12 * hhVar ) * mix( 1.0, 0.7, smoothstep( 0.86, 1.0, hhC ) ), hhK );
          }
        }`);
  }, 'v3');
}
