// Night on the field (v2 `polish`): what makes the farm at night a place to work in, not a dim noon.
//   houseLight(def, box) -> { y, r, clear, k } | null   pure: the light a lit house throws over the land round it. One of the
//        LAMP_N real lights (render/index.js _lamps), so it costs nothing extra. `clear` = it starts that far from the house's
//        middle: the walls and the moonlit roof keep their own colours; `r` = where it ends
//   nightLift(object)   people and pets: a brown dog on dark soil must not vanish. Moonlight from behind draws their outline
//        and their own colours come up a little. A shader term on the glow uniform (0 by day): no light, no draw call
import { addShaderPatch, LOOK } from './models.js';

/** Which houses light the land round them, how far (metres) and how strongly. The farmhouse reaches the near rows. */
const HOUSES = Object.freeze({ farmhouse: { r: 26, k: 0.72 }, barn: { r: 17, k: 0.5 } });

export function houseLight(def, box) {
  const h = HOUSES[def.id];
  if (!h || !box) return null;
  const half = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
  return { y: Math.min(4.2, box.max.y * 0.6), r: half + h.r - 4, clear: half + 0.4, k: h.k };
}

export function nightLift(object) {
  object.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && m.isMeshLambertMaterial) lift(m);
  });
  return object;
}

function lift(material) {
  return addShaderPatch(material, 'hh-moonrim', (shader) => {
    shader.uniforms.uMoonRim = LOOK.uGlow;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uMoonRim;')
      .replace('#include <opaque_fragment>', `if ( uMoonRim > 0.0 ) {
          float hhEdge = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );
          outgoingLight += uMoonRim * ( diffuseColor.rgb * vec3( 0.34, 0.33, 0.36 ) + vec3( 0.42, 0.52, 0.8 ) * ( hhEdge * hhEdge * 0.85 ) );
        }
        #include <opaque_fragment>`);
  }, 'v1');
}
