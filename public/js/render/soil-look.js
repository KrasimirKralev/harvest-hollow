// The beds of the field (v2 `builds`, reworked by v2 `polish`): one draw call, one geometry (objects-view.js plotGeometry),
// and no two beds alike. Everything here is a shader term on the soil batch, keyed on where the bed stands.
//   soilSign(out, color, { soil, k })   pure: a bed's instance colour. rgb = its state (wet, dry, ripe ...; r - b > 0.2 is the
//        ripe frame's sign), alpha = 1 + its golden soil level (0..3). EVERY setColor of a bed goes through it: a plain colour
//        keeps the old alpha, a hover would show the wrong level
//   addBedLook(material)
//        the rows     hoed by hand: they wander, each bed its own way; crumbs, damp and dry patches, a tone of its own
//        golden soil  the bed has three furrows: level 1 runs gold through the middle one, 2 through the outer two, 3 through
//                     all three, and the earth between them turns richer with each level. A gold hem lies round the top of
//                     every golden bed (a ripe bed's gold is its foot), and no snow drifts over it: level 1 must read too,
//                     under snow and between seedlings
//        ripe         the bed's lip is gold, calm near by and brighter with the distance (reads from the farthest zoom)
//        winter       the flanks lie in the snow; it drifts in over a corner, never from the same side
//        night        the moon lies on the crest of every row
import * as THREE from 'three';
import { addShaderPatch } from './models.js';
import { WORLD } from './world-uniforms.js';

export function soilSign(out, color, { soil = 0, k = 1 } = {}) {
  return out.set(color.r * k, color.g * k, color.b * k, 1 + (soil > 0 ? Math.min(3, soil) : 0));
}

const lin = (hex) => { const c = new THREE.Color(hex); return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`; };
/** plotGeometry's own valley and ridge colours: the wandering rows are drawn from the same two. */
export const EARTH = Object.freeze({ valley: '#573A29', ridge: '#7D5539' });

export function addBedLook(material) {
  return addShaderPatch(material, 'hh-bed', (shader) => {
    shader.uniforms.uBedSeason = WORLD.uSeason;
    shader.uniforms.uBedNight = WORLD.uNight;
    shader.uniforms.uBedTime = WORLD.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 hhBed;
        varying vec4 hhBedL;                               // x, z from the middle (1 = the plateau's edge), the rows' phase / 2 pi, golden level
        varying vec2 hhBedS;                               // two numbers of the bed's own, 0..1
        varying float hhBedRipe;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        hhBed = position;
        hhBedRipe = 0.0;
        // every vertex of a bed lies at least a plateau's half-width from the middle, so this tells a Giant's 3 x 3 bed
        float hhBig = step( 1.2, abs( position.x ) );
        float hhTop = mix( 0.775, 2.775, hhBig );
        hhBedL = vec4( position.xz / hhTop, ( position.z / hhTop * 0.5 + 0.5 ) * mix( 3.0, 7.0, hhBig ), 0.0 );
        hhBedS = vec2( 0.5 );
        #ifdef USE_BATCHING
          vec2 hhAt = batchingMatrix[ 3 ].xz;
          hhBed.xz += hhAt;
          hhBedS = fract( sin( vec2( dot( hhAt, vec2( 12.9898, 78.233 ) ), dot( hhAt, vec2( 39.346, 11.135 ) ) ) ) * 43758.5453 );
          #ifdef USE_BATCHING_COLOR
          {
            vec4 hhBc = getBatchingColor( getIndirectIndex( gl_DrawID ) );
            hhBedL.w = hhBc.a - 1.0;
            hhBedRipe = step( 0.2, hhBc.r - hhBc.b ) * mix( 0.5, 1.0, smoothstep( 40.0, 95.0, distance( batchingMatrix[ 3 ].xyz, cameraPosition ) ) );
          }
          #endif
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uBedSeason;
        uniform float uBedNight;
        uniform float uBedTime;
        varying vec3 hhBed;
        varying vec4 hhBedL;
        varying vec2 hhBedS;
        varying float hhBedRipe;
        float hhSn( vec2 p ) {
          vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
          vec4 h = fract( sin( i.x * 127.1 + i.y * 311.7 + vec4( 0.0, 127.1, 311.7, 438.8 ) ) * 43758.5453 );
          return mix( mix( h.x, h.y, f.x ), mix( h.z, h.w, f.x ), f.y );
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float hhEdge = max( abs( hhBedL.x ), abs( hhBedL.y ) );
        float hhOn = 1.0 - smoothstep( 1.0, 1.05, hhEdge );   // on the plateau, not on a flank
        float hhN1 = hhSn( hhBed.xz * 1.7 ); float hhN2 = hhSn( hhBed.xz * vec2( 4.3, 7.9 ) );
        // the rows wander, each bed its own way
        float hhWob = ( hhSn( vec2( hhBedL.x * 1.7 + hhBedS.x * 40.0, hhBedS.y * 17.0 ) ) - 0.5 ) * 0.34 + ( hhN2 - 0.5 ) * 0.16;
        float hhK0 = 0.5 + 0.5 * cos( hhBedL.z * 6.2832 );
        float hhK = 0.5 + 0.5 * cos( ( hhBedL.z + hhWob * hhOn ) * 6.2832 );
        diffuseColor.rgb *= mix( vec3( 1.0 ), mix( ${lin(EARTH.valley)}, ${lin(EARTH.ridge)}, hhK ) / mix( ${lin(EARTH.valley)}, ${lin(EARTH.ridge)}, hhK0 ), hhOn );
        diffuseColor.rgb *= ( 0.84 + 0.3 * hhBedS.x + 0.42 * ( hhN1 - 0.5 ) + 0.4 * ( hhN2 - 0.5 ) * hhOn ) * mix( vec3( 1.05, 1.0, 0.92 ), vec3( 0.96, 1.0, 1.05 ), hhBedS.y );
        float hhGold = 0.0;
        if ( hhBedL.w > 0.5 ) {
          // golden soil: which of the furrows run gold
          float hhRow = mod( floor( hhBedL.z + hhWob ), 3.0 );
          float hhMid = step( 0.5, hhRow ) * step( hhRow, 1.5 );
          float hhHas = hhBedL.w > 2.5 ? 1.0 : hhBedL.w > 1.5 ? 1.0 - hhMid : hhMid;
          float hhBit = hhSn( vec2( hhBedL.x * 6.0 + hhBedS.y * 30.0, hhRow * 7.3 + hhBedS.x * 50.0 ) );
          diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 1.4, 1.08, 0.66 ), 0.3 + hhBedL.w * 0.2333 );
          hhGold = hhHas * hhOn * smoothstep( 0.46, 0.04, hhK ) * mix( hhBedL.w > 1.5 ? 0.1 : 0.42, 0.82, smoothstep( 0.3, 0.8, hhBit ) ) * smoothstep( 1.0, 0.7, abs( hhBedL.x ) );
          hhGold = max( hhGold, hhOn * smoothstep( 0.8, 0.9, hhEdge + ( hhN2 - 0.5 ) * 0.1 ) * ( 0.34 + hhBedL.w * 0.08 ) );   // the hem
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.88, 0.43, 0.06 ), hhGold );
        }
        float hhFlank = 0.0;
        if ( uBedSeason > 2.5 || hhBedRipe > 0.0 ) {
          float hhN = sin( hhBed.x * 5.1 + sin( hhBed.z * 3.7 ) * 1.7 ) * sin( hhBed.z * 4.3 + 1.3 + sin( hhBed.x * 2.9 ) );
          hhFlank = ( 1.0 - smoothstep( 0.012, 0.08, hhBed.y + hhN * 0.03 ) ) * ( 1.0 - hhOn );
          if ( uBedSeason > 2.5 ) {
            // a drift over one corner, from a side of its own; a ripe bed is trodden clean, golden soil is warm
            vec2 hhDir = vec2( cos( hhBedS.x * 25.0 ), sin( hhBedS.x * 25.0 ) );
            float hhDrift = smoothstep( 0.0, 0.55, dot( hhBedL.xy, hhDir ) - 1.05 + ( hhN1 - 0.5 ) * 0.7 + ( hhN2 - 0.5 ) * 0.5 + ( hhBedS.y - 0.5 ) * 0.5 ) * hhOn * step( hhBedRipe, 0.0 ) * step( hhBedL.w, 0.5 );
            diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.86, 0.91, 1.0 ), max( hhFlank * 0.85, hhDrift * 0.85 ) );
          }
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.94, 0.6, 0.18 ), hhBedRipe * ( 1.0 - smoothstep( 0.05, 0.11, hhBed.y ) ) );
        }`)
      .replace('#include <opaque_fragment>', `
        // night: the moon lies on the crest of every row, and the earth is dark brown, not black
        if ( uBedNight > 0.01 ) outgoingLight += uBedNight * ( vec3( 0.045, 0.068, 0.135 ) * ( hhOn * smoothstep( 0.5, 1.0, hhK ) ) + diffuseColor.rgb * vec3( 0.31, 0.29, 0.36 ) );
        if ( hhGold > 0.0 ) {
          float hhWink = sin( uBedTime * 1.7 + hhBedS.x * 30.0 + hhBedL.x * 3.0 );
          outgoingLight += vec3( 1.0, 0.62, 0.16 ) * hhGold * ( 0.09 + 0.5 * smoothstep( 0.9, 1.0, hhWink ) );
        }
        outgoingLight += vec3( 1.0, 0.56, 0.12 ) * ( hhBedRipe * ( 1.0 - smoothstep( 0.05, 0.11, hhBed.y ) ) * mix( 0.06, 0.14, uBedNight ) );
        #include <opaque_fragment>`);
  }, 'v4');
}
