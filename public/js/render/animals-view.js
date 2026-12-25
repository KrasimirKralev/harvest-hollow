// Animals on the farm (GDD §3.4 rules 4-10, §7.2, §8.6; tech §10.6): every animal lives inside its home's
// yard and wanders there deterministically (both screens show the same cow at the same spot with zero
// traffic), shows its needs on the model (hungry thought cloud, product bubble bobbing at 120 BPM, eating,
// happy jig, sleepy at night), babies are small with big heads, petting leans in with hearts. At most 8
// skinned animals near the camera; the rest are rigid instanced meshes with procedural bob/waddle/peck.
// Owned by the render-life lane.
//
// createAnimalsView(layers, overlay, toScreenM, { now? }) -> animals
//   animals.setNow(fn)                         server clock (ms); wander and timers use it
//   animals.setState(state) / animals.sync(ids, topics, state)   like objects-view: rebuild / re-read ids
//   animals.update(dt) -> 0|1|2                per frame (dt seconds)
//   animals.setFocus(x, z, dist)               camera target (metres) and distance: skinned budget and LOD
//   animals.positionOf(id) -> THREE.Vector3 | null   current position (metres; fx and picking)
//   animals.pickables() -> [{ id, x, z, r, h, pet? }]  cheap picking proxies (metres); the farmers' pets follow
//                                              as { id: 'pet:<owner>', pet: <owner> } (PET_PICKS, avatars-view)
//   animals.onEvent(ev, meta)                  fed / tended / collected / petted / placed / bought: animation
//   animals.pet(id)                            lean into the hand + hearts (also from onEvent 'petted')
//   animals.setFx(fx) / setMotion(mode) / setNight(0..1) / stats() -> { animals, skinned, rigid }
//   animals.needs() -> number                  hungry + product-ready animals (the calm board, RD-40)
//   animals.setSkinnedMax(n)                   mobile wave: the skinned budget (phones keep fewer; default SKINNED_MAX)
// Release 1.0 (life-feel): D4 (features#F4) the name tags over named animals (render/name-tags.js), driven from here
// (setState / sync read farm.names, update() places them; animals.nameTags() -> the module, stats() adds `tags`);
// G4 (graphics#3) every animal material takes the 2-tap shadow lookup (ground.js cheapShadows) like the other
// receivers, now that phones draw a 1024 shadow map on High.
// State language (visual-08): hungry = an amber thought cloud with a trough, ready = a white bubble with the
// product and a green check, working = a small progress ring; all three keep their size on screen (32 / 40 /
// 20 px). Hens are chunkier and come in chestnut, buff and cream (by id); sheep walk instead of hopping.
// Wave 2 (M1b) behaviours, all deterministic in (id, server time) like the wander, all cosmetic:
//   ducks swim: most wander segments end in the pond (manifest `water` of home:duck_pond), afloat with a gentle bob
//     and a ripple trail; on land they waddle
//   pigs root: idle pigs push their snouts into the ground with little dirt puffs; one in the mud wallows
//   goats climb: some segments end on a perch (the boulder, the platform: manifest `perches`) and they stand on top
//   bees swarm: a colony is a cloud of bees looping round its hive and flying out to the forage within 4 tiles
//     (decor with effect.forage, flower crops, flowering trees); none fly at night or in the rain
//   horses: walk, graze and stand; a farmer who rides (avatars-view ride()) takes one horse out of the stable
//   every pen keeps its animals out of each other and clear of the trough and the ramp (manifest `avoid`; herd.js)
// Version 2 (life lane):
//   night (glitch 8: every animal froze where it stood): at dusk each goes to its own place in the pen (herd.js bedSpots),
//     lies down over a second (its legs fold under it: a vertex patch of the instanced material, so a sleeping animal
//     is a rigid one and no skeleton runs at night), breathes slowly, gets up for its feed, and at dawn walks off again.
//     A swimming duck sleeps afloat. Need bubbles stay, lower.
//   an animal never jumps: whatever changes where it should be (dusk, dawn, a meal, a show, a new neighbour) it walks
//     there (`offX`), and no frame moves it farther than its legs would (`reach`); V1 threw cows up to 3 m about a full pen
//   pens nobody can see do not run (S1.5): no pose, no skeleton, no instance (`penOnScreen`); their needs still count
//   animals.setWeather(rain 0..1)            bees stay in when it rains
// The animal object shape it reads (rules lane; every field optional except def and home):
//   { def, home, bornAt?, adultAt?, fedAt?: null|t, readyAt?: null|t, ribbon?|prized?, name? }
//   baby  = now < adultAt (or now < bornAt + def.babyMs); hungry = adult with no cycle running (readyAt null);
//   ready = readyAt <= now (the product waits on the animal); eating = within 1.6 s after fedAt.
import * as THREE from 'three';
import { TILE_M } from '../../../shared/content/config.js';
import { defOf, cropOf, BREEDING, WAGON, featureOf, isLive } from '../../../shared/content/index.js';
import { models, wrapLighting, addShaderPatch } from './models.js';
import { setIcon } from './icons.js';
import { homeTier, ARRIVE, arriveScale } from './objects-view.js';
import { cheapShadows, shadowKernelKey } from './ground.js';
import { createNameTags } from './name-tags.js';
import { WANT } from './renderer.js';
import { nightLift } from './night-field.js';
import { createPressFeel } from './press-feel.js';
import { createNeedSpots } from './need-spots.js';
import { lidOf, LID_GLSL } from './lids.js';
import { fitBody, packBodies, bodyOf, bedSpots, shallowYard, turnAlong, ownRoom, shuffle, lieOf, LIE_S, LIE_GLSL, lieDrop, ease01 } from './herd.js';
import { WORLD } from './world-uniforms.js';

export { fitBody };

export const SKINNED_MAX = 8;
export const WANDER_MS = 6000;
/** Chunkier farm animals, so they read beside roofs (visual-09); hens 11 % smaller than wave 1 so a full coop does
 *  not crowd its own ramp (VISUAL-AFTER C2). Pigs 0.95 (v2, glitch 7; was 1.05): a full pen of eight has room for them. */
export const SPECIES_SCALE = Object.freeze({ chicken: 1.24, duck: 1.25, sheep: 1.15, cow: 1.1, pig: 0.95, goat: 1.0, horse: 1.0, quail: 1.45, bison: 1.08 });
/** Wave 5: a bison calf is cinnamon-red (the "red dog" of the herd): a colour multiplier over the brown coat, on both its
 *  near (skinned) and far (rigid) look; other babies keep their parents' colours. */
export const BABY_TINT = Object.freeze({ bison: Object.freeze([1.6, 1.12, 0.78]) });
/** Species that roll in their pen's dust patch (`dust` anchor): the alpacas (wave 3) and the bison's wallow (wave 5). */
export const DUST_ROLLERS = new Set(['alpaca', 'bison']);
/** A baby's size against its grown-up: 0.6 of the adult model, except where the baby has a model of its own (the chick
 *  is modelled chick-sized: at 0.6 it was a speck by the trough; live requests 2026-10-04 "real yellow chicks"). */
export const BABY_SCALE = Object.freeze({ chicken: 0.9, quail: 0.75 });
export const babyScale = (def) => BABY_SCALE[def] ?? 0.6;
/** An adult skinned animal's head scale (RD-14: heads x1.15, the friendlier farm proportions). */
export const ADULT_HEAD = 1.15;
/** Three coats per species (RD-14, QA wave 2): colour multipliers over the model's own paint (the first is the model
 *  as built). A herd reads as individuals: chocolate and fawn cows, rosy and dusky pigs, oatmeal and grey sheep, tan
 *  and grey goats, bay and palomino horses. */
export const COATS = Object.freeze({
  cow: [[1, 1, 1], [0.78, 0.68, 0.6], [1.08, 1.0, 0.86]],
  pig: [[1, 1, 1], [1.04, 0.9, 0.9], [0.9, 0.84, 0.8]],
  sheep: [[1, 1, 1], [0.94, 0.9, 0.84], [0.78, 0.76, 0.74]],
  goat: [[1, 1, 1], [0.96, 0.84, 0.7], [0.82, 0.8, 0.78]],
  horse: [[1, 1, 1], [0.72, 0.62, 0.56], [1.14, 1.0, 0.8]],
});
/** The coat of an animal (deterministic per id): a multiplier [r, g, b]. */
export function coatOf(def, id) {
  const list = COATS[def];
  return list ? list[hash32(id, 'coat') % list.length] : COATS.cow[0];
}

// ---- Bred coats (wave 3, GDD §3.4 Breeding Barn): a bred baby carries `coat` (BREEDING.coats: white 40 % / brown 30 % /
// spotted 25 % / golden 5 %; the Seasonal Track's season coats: BREEDING.seasonCoats). The models carry a coat mask
// (`_coat`: the fleece or hide vs the muzzle, hooves, horns, eyes and mane; the patches a spotted coat paints; the
// lightness), and a coat recolours exactly the coat vertices keeping their shading. Animals without a coat (bought
// ones) keep their look and the three individual tints above. mode 1 solid, 2 spotted, 3 golden (gold with a lighter
// shimmer on the spot mask, and a glint now and then).
/** Per coat: the mode and, per species (`_` = any other), [base, spot] in sRGB hex. */
export const COAT_PALETTE = Object.freeze({
  white: { mode: 1, _: ['#F4F0E7'], cow: ['#F7F3EC'], pig: ['#F8E2DC'], horse: ['#EEE9E1'], sheep: ['#FBF8F1'], goat: ['#F8F5EE'], alpaca: ['#FBF6EC'],
    chicken: ['#FBF6EC'], duck: ['#FFFFFF'] },
  brown: { mode: 1, _: ['#8E5A3A'], cow: ['#7E4A2C'], pig: ['#B4683E'], horse: ['#7A4526'], sheep: ['#7E5C44'], goat: ['#8C5C3A'], alpaca: ['#A8764C'],
    chicken: ['#9A5B34'], duck: ['#8C6A48'] },
  spotted: { mode: 2, _: ['#F5F1E8', '#5A4636'], cow: ['#F9F6F0', '#2B2727'], pig: ['#F4DCD4', '#3A3030'], horse: ['#F2EEE6', '#6E4630'], sheep: ['#FBF8F1', '#4A3A34'],
    goat: ['#F8F5EE', '#7A5636'], alpaca: ['#FBF6EC', '#8A5636'], chicken: ['#F4EEE4', '#6A5E58'], duck: ['#FFFFFF', '#7E6A54'] },
  golden: { mode: 3, _: ['#E2AE3E', '#FFE29A'] },
});
/** The season coats' spot colour (their base is BREEDING.seasonCoats[].hue): blossom and frost dapple white. */
const SEASON_SPOT = Object.freeze({ blossom: '#FFFFFF', sunkissed: '#FFE7A8', russet: '#7A3418', frost: '#FFFFFF' });
const SEASON_HUE = Object.freeze({ blossom: '#F4B6C8', sunkissed: '#F2C46B', russet: '#B5562E', frost: '#DDE8F2' });
/** The coat id an animal object carries (`coat: 'golden'` or `coat: { id }`), or null (a bought animal). */
export function coatId(o) {
  const c = o && o.coat;
  if (typeof c === 'string' && c) return c;
  if (c && typeof c === 'object' && typeof c.id === 'string') return c.id;
  return null;
}
const lin3 = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
/** The colours of a coat on a species: { mode, a: linear [r, g, b], b: linear [r, g, b] } or null (no coat). Pure. */
export function coatColors(def, id) {
  if (!id) return null;
  const pal = Object.hasOwn(COAT_PALETTE, id) ? COAT_PALETTE[id] : null;
  if (pal) {
    const [a, b] = (Object.hasOwn(pal, def) ? pal[def] : null) || pal._;
    return { mode: pal.mode, a: lin3(a), b: lin3(b || a) };
  }
  const sold = WAGON.coats.find((c) => c.id === id);   // version 2: the merchant's coats, dappled like a season's
  if (sold) return { mode: 2, a: lin3(sold.hue), b: lin3(sold.spot) };
  const season = (BREEDING && Array.isArray(BREEDING.seasonCoats) ? BREEDING.seasonCoats : []).find((c) => c.id === id);
  const hue = (season && season.hue) || (Object.hasOwn(SEASON_HUE, id) ? SEASON_HUE[id] : null);
  if (hue) return { mode: 2, a: lin3(hue), b: lin3(Object.hasOwn(SEASON_SPOT, id) ? SEASON_SPOT[id] : '#FFFFFF') };
  // an unknown coat (a later content addition): a stable tint from its id, solid
  const c = new THREE.Color().setHSL((hash32(id, 'hue') % 360) / 360, 0.45, 0.62, THREE.SRGBColorSpace);
  return { mode: 1, a: [c.r, c.g, c.b], b: [c.r, c.g, c.b] };
}
/** The GLSL shared by both coat patches: recolour a coat vertex to the coat keeping its lightness (k.z = lightness / 2). */
const COAT_GLSL = /* glsl */`
vec3 hhCoat( vec3 c, vec3 k, vec3 a, vec3 b, float m ) {
  if ( m < 0.5 || k.x < 0.5 ) return c;
  vec3 t = ( m > 1.5 && k.y > 0.5 ) ? b : a;
  return t * clamp( k.z * 2.0, 0.5, 1.45 );
}`;
/** A skinned clone's material: the coat from uniforms { a, b, m } (THREE uniform objects). */
export function coatPatchUniform(material, u) {
  addShaderPatch(material, 'hh-coat', (shader) => {
    shader.uniforms.uCoatA = u.a; shader.uniforms.uCoatB = u.b; shader.uniforms.uCoatM = u.m;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 _coat;\nvarying vec3 vCoat;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoat = _coat;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uCoatA;\nuniform vec3 uCoatB;\nuniform float uCoatM;\nvarying vec3 vCoat;\n${COAT_GLSL}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = hhCoat( diffuseColor.rgb, vCoat, uCoatA, uCoatB, uCoatM );');
  }, 'u1');
  return material;
}
/** The rigid instanced animals' material: the coat per instance (attributes iCoatA, iCoatB, iCoatM) and lying down (iLie). */
export function coatPatchInstanced(material) {
  addShaderPatch(material, 'hh-coat', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 _coat;\nattribute vec3 iCoatA;\nattribute vec3 iCoatB;\nattribute float iCoatM;\nattribute vec4 iLie;\nattribute vec3 aLid;\nvarying vec3 vCoat;\nvarying vec3 vCoatA;\nvarying vec3 vCoatB;\nvarying float vCoatM;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvCoat = _coat; vCoatA = iCoatA; vCoatB = iCoatB; vCoatM = iCoatM;${LID_GLSL}${LIE_GLSL}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCoat;\nvarying vec3 vCoatA;\nvarying vec3 vCoatB;\nvarying float vCoatM;\n${COAT_GLSL}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = hhCoat( diffuseColor.rgb, vCoat, vCoatA, vCoatB, vCoatM );');
  }, 'i3');
  return material;
}

// ---- Babies with their own proportions (wave 3, RD-15: "piglets, kids and foals are scaled adults"): the rigid `:baby`
// keys are baked with these bone scales (tools/build-assets.mjs UAA_BABY / FA_BABY); a near, skinned baby gets the same
// bones on its adult clone, re-grounded, so near and far agree. The head is set per frame (after the clip pose).
const UAA_BABY_BONES = Object.freeze({ Head: 1.5, 'FrontUpperLeg.L': 0.82, 'FrontUpperLeg.R': 0.82, 'BackUpperLeg.L': 0.82, 'BackUpperLeg.R': 0.82, Neck1: 0.85 });
const FA_BABY_BONES = Object.freeze({ Head: 1.45, 'FrontUpLeg.L': 0.85, 'FrontUpLeg.R': 0.85, 'BackUpLeg.L': 0.85, 'BackUpLeg.R': 0.85 });
export const BABY_BONES = Object.freeze({ cow: UAA_BABY_BONES, horse: UAA_BABY_BONES, alpaca: UAA_BABY_BONES, goat: UAA_BABY_BONES, pig: FA_BABY_BONES, sheep: FA_BABY_BONES });

// ---- Nursery personalities (wave 3, GDD §3.4 Nursery: "Sleepy / Playful / Grumpy — the idle animation set"): which idle
// clips an animal picks, how fast it plays them, and what it does now and then. Pure data; `personalityOf(o)` reads the
// object's `pers` (rules-economy, breeding.js nursePick).
export const PERSONALITY = Object.freeze({
  sleepy: { idles: ['Graze', 'Idle', 'Graze'], scale: 0.6, rest: 0.45, hop: 0 },
  playful: { idles: ['Idle2', 'Idle', 'Jump'], scale: 1.25, rest: 0, hop: 0.3 },
  grumpy: { idles: ['Idle', 'Idle', 'React'], scale: 0.85, rest: 0, hop: 0 },
});
export function personalityOf(o) {
  // rules-economy keeps the Nursery's pick in `pers` (breeding.js); `personality` is read too
  const p = o && (o.pers ?? o.personality ?? (o.nursery && o.nursery.personality));
  return typeof p === 'string' && Object.hasOwn(PERSONALITY, p) ? p : null;
}
/** The horse show's events (rules-goals names; any of them starts the show trot) and how long a horse shows (s). */
export const HORSE_SHOW_EVENTS = new Set(['horseShow', 'horseShown', 'showEntered', 'horseShowEntered', 'horseShowRibbon']);
export const SHOW_S = 9;
/** Riders: pid -> true while that farmer is on horseback (avatars-view writes, this view hides that many horses). */
export const RIDERS = new Map();
/** Pets: owner pid -> { x, z, r, h } of the dog or cat that follows them (avatars-view writes each frame). They join
 *  `pickables()` as `{ id: 'pet:<pid>', pet: <pid>, ... }` so one ray test covers animals and pets. */
export const PET_PICKS = new Map();
/** Bees drawn per colony (more when the honey is ready) and their size multiplier so they read as dots. */
export const BEES = Object.freeze({ swarm: 6, ready: 9, foragers: 3, scale: 2.6 });
/** Hen colour variants (visual-22): chestnut v0, buff v1, cream v2, picked from the id exactly like the coop
 *  panel's portrait (ui/panels/animals.js animalTint: plain FNV-1a % 3), so "the cream hen" is the same hen in
 *  both places. Other species have one look. */
export function variantKey(defId, id, has = () => true) {
  if (defId !== 'chicken' || typeof id !== 'string') return null;
  let x = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { x ^= id.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
  const k = `animal:chicken:v${x % 3}`;
  return has(k) ? k : null;
}
/** Screen size (px) of each need bubble (visual-08; RD-09: 35-40 % less area, the farm leads). */
export const BUBBLE_PX = Object.freeze({ hungry: 26, ready: 32, working: 17 });
/** From this camera distance (m) a pen shows one aggregated need bubble (RD-09). v2: 55 -> 40 m, so the default view of
 *  every phone (44-64 m with the closer framing) keeps one per pen; the single animals' bubbles come when you zoom in. */
export const WIDE_DIST = 40;
/** World size (metres) for `px` pixels at camera distance `dist` (the badges' screen-stable rule). */
export const bubbleSize = (px, dist) => Math.min(3.2, Math.max(0.55, dist * 0.045)) * (px / 75);
/** The ready bubble's bob (m): it rises this far above its anchor (drawNeeds). */
export const BUBBLE_BOB = 0.1;
/**
 * QA r2 L2-08 (va#3): the height (m) of a name tag's foot so it stands clear above its animal's need bubble on screen
 * (the tags sat on the ducks' egg bubbles at near zoom). `y` is the tag's own height, `h` the bubble's anchor and `sz`
 * its world size; `up` = screen px per metre up and `k` = screen px per metre across the view, both measured at the
 * animal (a sprite faces the camera: its screen height is k * sz, while a world-y lift shows as up px). Pure.
 */
export function tagFoot(y, h, sz, up, k, gapPx = 4) {
  if (!(up > 0.5) || !(k > 0)) return Math.max(y, h + BUBBLE_BOB + sz * 2.5);
  return Math.max(y, h + BUBBLE_BOB + (k * sz + gapPx) / up);
}

// ---------------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)

/** FNV-1a over the id and integer keys -> uint32 (deterministic on both screens). */
export function hash32(id, ...keys) {
  let h = 2166136261;
  const s = `${id}|${keys.join('|')}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return h >>> 0;
}
const unit = (h) => h / 4294967296;

/** Animal status from its object and the server time. */
export function animalStatus(o, now, def = null) {
  const babyMs = def && Number.isFinite(def.babyMs) ? def.babyMs : 0;
  let baby = false;
  if (Number.isFinite(o.adultAt)) baby = now < o.adultAt;
  else if (Number.isFinite(o.grownAt)) baby = now < o.grownAt;
  else if (typeof o.baby === 'boolean') baby = o.baby;
  else if (Number.isFinite(o.bornAt) && babyMs) baby = now < o.bornAt + babyMs;
  const hasCycle = o.readyAt !== null && o.readyAt !== undefined;
  const ready = hasCycle && now >= o.readyAt;
  const eatingFor = Number.isFinite(o.fedAt) ? now - o.fedAt : Infinity;
  return {
    baby,
    ready,
    hungry: !baby && !hasCycle,
    producing: hasCycle && now < o.readyAt,
    eating: eatingFor >= 0 && eatingFor < 1600,
    jig: eatingFor >= 1600 && eatingFor < 2200,
    ribbon: !!(o.ribbon || o.prized || o.blueRibbon),
  };
}

/** Rotate a model-space yard rect [x0, z0, x1, z1] by rot quarter turns. */
export function rotateRect([x0, z0, x1, z1], rot) {
  const pts = [[x0, z0], [x1, z1]].map(([x, z]) => {
    switch (((rot % 4) + 4) % 4) {
      case 1: return [z, -x];
      case 2: return [-x, -z];
      case 3: return [-z, x];
      default: return [x, z];
    }
  });
  return [Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1]), Math.max(pts[0][0], pts[1][0]), Math.max(pts[0][1], pts[1][1])];
}

/** Species whose body stays fully inside the rails (fitBody margin -0.1). */
const BIG_BODIES = new Set(['cow', 'horse', 'alpaca', 'bison']);

/** Home spots for n occupants: an even grid over the yard (metres, world), stable for a given n. */
export function yardSpots(rect, n) {
  const [x0, z0, x1, z1] = rect;
  const w = Math.max(0.1, x1 - x0); const d = Math.max(0.1, z1 - z0);
  const cols = Math.max(1, Math.round(Math.sqrt((n * w) / d)));
  const rows = Math.max(1, Math.ceil(n / cols));
  const out = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols; const r = Math.floor(i / cols);
    out.push({ x: x0 + ((c + 0.5) / cols) * w, z: z0 + ((r + 0.5) / rows) * d });
  }
  return out;
}

/** Deterministic wander target for segment k: within `radius` of the spot, clamped into the yard. */
export function wanderPoint(id, k, spot, rect, radius) {
  const h = hash32(id, k);
  if (unit(hash32(id, k, 'stay')) < 0.32) return { x: spot.x, z: spot.z, stay: true };
  const a = unit(h) * Math.PI * 2;
  const r = Math.sqrt(unit(hash32(id, k, 'r'))) * radius;
  const [x0, z0, x1, z1] = rect;
  return { x: Math.min(x1 - 0.3, Math.max(x0 + 0.3, spot.x + Math.cos(a) * r)), z: Math.min(z1 - 0.3, Math.max(z0 + 0.3, spot.z + Math.sin(a) * r)), stay: false };
}

// (v2) the walk of the running segment, kept until the next one: its six hashes ran for every animal on every frame
const walks = new Map();
function walkOf(id, k, spot, rect, radius) {
  let w = walks.get(id);
  if (w && w.k === k && w.spot === spot && w.rect === rect && w.radius === radius) return w;
  const a = wanderPoint(id, k - 1, spot, rect, radius);
  const b = wanderPoint(id, k, spot, rect, radius);
  const dist = Math.hypot(b.x - a.x, b.z - a.z);
  w = { k, spot, rect, radius, a, b, dist, delay: unit(hash32(id, k, 'd')) * 0.8,
    face: dist > 0.05 ? Math.atan2(b.x - a.x, b.z - a.z) : (unit(hash32(id, k, 'f')) * 2 - 1) * Math.PI };
  if (walks.size > 4000) walks.clear();
  walks.set(id, w);
  return w;
}

/** Where an animal is at server time t (ms): eased walks between segment targets, then idling. */
export function wanderPose(id, t, spot, rect, { radius = 2.5, speed = 0.6 } = {}) {
  const k = Math.floor(t / WANDER_MS);
  const { a, b, dist, delay, face } = walkOf(id, k, spot, rect, radius);
  const into = (t - k * WANDER_MS) / 1000;
  const dur = Math.min(4.5, Math.max(0.6, dist / speed));
  const p = Math.min(1, Math.max(0, (into - delay) / dur));
  const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;      // ease in-out
  const walking = p > 0 && p < 1 && dist > 0.05;
  return { x: a.x + (b.x - a.x) * e, z: a.z + (b.z - a.z) * e, walking, face, speed: walking ? dist / dur : 0, phase: into, seg: k, since: into - delay - dur };
}

/** A pose along segment targets from `targetAt(k)` (wanderPose's walk, any target rule: ponds, perches). Pure. */
export function pathPose(id, t, targetAt, { speed = 0.6, maxDur = 4.5 } = {}) {
  const k = Math.floor(t / WANDER_MS);
  const a = targetAt(k - 1); const b = targetAt(k);
  const into = (t - k * WANDER_MS) / 1000;
  const delay = unit(hash32(id, k, 'd')) * 0.8;
  const dist = Math.hypot(b.x - a.x, b.z - a.z);
  const dur = Math.min(maxDur, Math.max(0.6, dist / speed));
  const p = Math.min(1, Math.max(0, (into - delay) / dur));
  const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
  const walking = p > 0 && p < 1 && dist > 0.05;
  const face = dist > 0.05 ? Math.atan2(b.x - a.x, b.z - a.z) : (unit(hash32(id, k, 'f')) * 2 - 1) * Math.PI;
  return { x: a.x + (b.x - a.x) * e, z: a.z + (b.z - a.z) * e, walking, face, speed: walking ? dist / dur : 0, phase: into, seg: k, since: into - delay - dur };
}

// ---- Hungry hens wait in the coop (wave 5, owner wish list 1 #4: "a chicken that has not been fed walks into its coop and
// stays inside until fed; fed ones come out and wander"). Cosmetic and the same on both screens: hungry is the rules' state
// (adult, no cycle running), so a hen hungry when a screen first sees it is simply inside; one that turns hungry while the
// screen watches (its egg collected, a newcomer, a chick grown up) walks over, up the ramp and in; a fed one comes out
// `INDOOR.outDelay` + its own stagger after `fedAt` (server time: both screens agree) and trots back into the wander. The
// home's model says where its door is (manifest `door`: [footX, footZ, sillX, sillY, sillZ, inX, inZ], model metres, see
// tools/build-assets.mjs); a home without one keeps its hens outside, as before.
/** Species that wait inside while hungry (when their home's model has a door). */
export const INDOOR_HUNGRY = new Set(['chicken', 'quail']);
/** inSpeed / outSpeed m/s; outDelay + up to outStagger ms after fedAt a hen comes out; it eases into its wander over
 *  `settle` s; a hen bought (or born) less than `newcomer` ms ago looks round the yard for `look` s before it goes in. */
export const INDOOR = Object.freeze({ inSpeed: 0.75, outSpeed: 0.7, outDelay: 700, outStagger: 1400, settle: 1.6, newcomer: 12_000, look: 2.5, pop: 0.25 });

/** Walk a polyline of points [{ x, z, y? }] at `speed` m/s, `s` seconds in (pure): where, how high, which way, still
 *  walking, and done (at the last point). */
export function polyWalk(pts, s, speed) {
  let left = Math.max(0, s) * speed;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]; const b = pts[i];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const face = d > 1e-4 ? Math.atan2(b.x - a.x, b.z - a.z) : 0;
    if (left <= d) {
      const k = d > 1e-6 ? left / d : 1;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * k, face, walking: true, done: false };
    }
    left -= d;
  }
  const z = pts[pts.length - 1]; const y = pts[pts.length - 2] || z;
  return { x: z.x, z: z.z, y: z.y || 0, face: Math.atan2(z.x - y.x, z.z - y.z), walking: false, done: true };
}
/** How long (s) a polyline takes at `speed`. Pure. */
export function polyTime(pts, speed) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return d / Math.max(1e-6, speed);
}
/** When (server ms) a hen fed at `fedAt` steps out of the door: a delay and its own stagger, so a flock files out. Pure. */
export function outAt(id, fedAt) {
  return fedAt + INDOOR.outDelay + (hash32(id, 'out') % 1000) / 1000 * INDOOR.outStagger;
}

/** A point inside a disc for segment k (deterministic). */
function discPoint(id, k, salt, cx, cz, r) {
  const a = unit(hash32(id, k, salt, 'a')) * Math.PI * 2;
  const d = Math.sqrt(unit(hash32(id, k, salt, 'r'))) * r;
  return { x: cx + Math.cos(a) * d, z: cz + Math.sin(a) * d };
}

/**
 * Where a duck is at time t: like wanderPose, but about seven segments in ten end in the pond (world disc
 * `water` = { x, z, r }), the rest on the bank. `swim` is true while the duck is over the water. Pure.
 */
export function pondPose(id, t, spot, rect, water, { speed = 0.45 } = {}) {
  const target = (k) => {
    if (unit(hash32(id, k, 'pond')) < 0.72) return discPoint(id, k, 'w', water.x, water.z, water.r * 0.72);
    for (let tries = 0; tries < 4; tries++) {
      const p = wanderPoint(id, k * 7 + tries, spot, rect, 2.2);
      if (Math.hypot(p.x - water.x, p.z - water.z) > water.r * 1.08) return p;
    }
    return { x: spot.x, z: spot.z };
  };
  const p = pathPose(id, t, target, { speed, maxDur: 5.5 });
  p.swim = Math.hypot(p.x - water.x, p.z - water.z) < water.r * 0.95;
  return p;
}

/** A goat's pose: about three segments in ten end on a perch (the boulder, the platform). Pure. */
export function climbPose(id, t, spot, rect, perches, { radius = 2.5, speed = 0.6 } = {}) {
  const target = (k) => {
    if (perches.length && unit(hash32(id, k, 'perch')) < 0.3) {
      const q = perches[hash32(id, k, 'which') % perches.length];
      return discPoint(id, k, 'pc', q.x, q.z, q.r * 0.45);
    }
    return wanderPoint(id, k, spot, rect, radius);
  };
  return pathPose(id, t, target, { speed });
}

/**
 * An alpaca's pose (wave 3): like wanderPose, but about one segment in five ends in the paddock's dust patch (world disc
 * `dust` = { x, z, r }), where it lies down and rolls (`bathe`), and one in five on the knoll (perches). Pure.
 */
export function dustPose(id, t, spot, rect, dust, perches, { radius = 2.5, speed = 0.6 } = {}) {
  const target = (k) => {
    const u = unit(hash32(id, k, 'dust'));
    if (dust && u < 0.2) return discPoint(id, k, 'd', dust.x, dust.z, dust.r * 0.5);
    if (perches && perches.length && u > 0.8) { const q = perches[hash32(id, k, 'which') % perches.length]; return discPoint(id, k, 'pc', q.x, q.z, q.r * 0.4); }
    return wanderPoint(id, k, spot, rect, radius);
  };
  const p = pathPose(id, t, target, { speed });
  p.inDust = !!dust && Math.hypot(p.x - dust.x, p.z - dust.z) < dust.r * 0.85;
  return p;
}
/** A horse at the show (wave 3, the Fair horse show): trotting laps of an oval (centre, rx, rz) from time t0 (s). Pure. */
export function trotPose(t, t0, { x, z, rx, rz, speed = 2.2 }) {
  const per = (Math.PI * (rx + rz)) / speed;                         // seconds a lap (Ramanujan-ish perimeter)
  const a = ((t - t0) / per) * Math.PI * 2;
  const px = x + Math.sin(a) * rx; const pz = z + Math.cos(a) * rz;
  const face = Math.atan2(Math.cos(a) * rx, -Math.sin(a) * rz);       // along the tangent
  return { x: px, z: pz, walking: true, face, speed, phase: t - t0, seg: -2, since: 0, trot: true };
}
/** Whether an idle animal lies down this segment (an alpaca cushes now and then; a sleepy one often). Pure. */
export function cushes(def, id, seg, personality = null) {
  const k = personality === 'sleepy' ? 0.45 : def === 'alpaca' ? 0.18 : 0;
  return k > 0 && unit(hash32(id, seg, 'cush')) < k;
}

/** The height a goat stands at on a perch ([{ x, z, r, y }] world), rising over the perch's rim. Pure. */
export function perchY(x, z, perches) {
  let y = 0;
  for (const q of perches || []) {
    const d = Math.hypot(x - q.x, z - q.z);
    const k = Math.min(1, Math.max(0, (q.r * 1.15 - d) / (q.r * 0.4)));
    y = Math.max(y, q.y * k * k * (3 - 2 * k));
  }
  return y;
}

/** One bee of a colony at time t (seconds): orbiting bees loop round the hive, foragers shuttle to a flower. Pure. */
export function beePose(hive, j, t, { forage = null, forager = false, seed = 0 } = {}) {
  const h = (k) => unit(hash32(`bee${seed}`, j, k));
  if (forager && forage) {
    const period = 6 + h('p') * 4;
    const ph = ((t / period) + h('o')) % 1;
    const k = ph < 0.5 ? ph * 2 : (1 - ph) * 2;                 // out and back
    const e = k * k * (3 - 2 * k);
    const wob = Math.sin(t * 7 + j) * 0.12;
    return { x: hive.x + (forage.x - hive.x) * e + wob, y: hive.y + 0.35 + Math.sin(e * Math.PI) * 1.1, z: hive.z + (forage.z - hive.z) * e + Math.cos(t * 6 + j) * 0.12,
      face: Math.atan2(forage.x - hive.x, forage.z - hive.z) + (ph < 0.5 ? 0 : Math.PI) };
  }
  const r = 0.35 + h('r') * 0.6; const w = (1.3 + h('w') * 1.4) * (h('s') < 0.5 ? 1 : -1); const a = t * w + h('a') * 6.28;
  return { x: hive.x + Math.cos(a) * r + Math.sin(t * 1.7 + j) * 0.08, y: hive.y + 0.15 + h('y') * 0.6 + Math.sin(t * 2.3 + j * 1.3) * 0.12,
    z: hive.z + Math.sin(a) * r * 0.85, face: a + (w > 0 ? Math.PI / 2 : -Math.PI / 2) };
}

// ---------------------------------------------------------------------------------------------------
function blobTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(40,28,14,0.45)'); gr.addColorStop(0.6, 'rgba(40,28,14,0.2)'); gr.addColorStop(1, 'rgba(40,28,14,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A bubble texture (visual-08): an amber thought cloud with a trough (hungry), or a white bubble with the
 *  product and a small green check (ready). */
function bubbleTexture(icon, kind) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const draw = (img) => {
    g.clearRect(0, 0, 128, 128);
    if (kind === 'hungry') {
      g.fillStyle = '#FFE7B0'; g.strokeStyle = '#C98A2B'; g.lineWidth = 6;
      g.beginPath();
      for (const [x, y, r] of [[64, 52, 38], [32, 60, 24], [96, 60, 24], [46, 32, 22], [82, 32, 22]]) { g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2); }
      g.fill(); g.stroke();
      g.beginPath(); g.arc(64, 52, 35, 0, Math.PI * 2); g.fill();
      for (const [x, y, r] of [[44, 100, 9], [32, 117, 5]]) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); g.stroke(); }
      // the trough with grain
      g.fillStyle = '#8A5A35'; g.strokeStyle = '#5A3418'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(36, 50); g.lineTo(92, 50); g.lineTo(84, 74); g.lineTo(44, 74); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#F2C94C';
      g.beginPath(); g.ellipse(64, 50, 26, 7, 0, Math.PI, 0); g.fill();
      g.fillStyle = '#5A3418'; g.fillRect(40, 72, 5, 10); g.fillRect(83, 72, 5, 10);
    } else {
      g.fillStyle = '#FFFFFF'; g.strokeStyle = '#7A4B2C'; g.lineWidth = 6;
      g.beginPath(); g.arc(64, 56, 46, 0, Math.PI * 2); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(52, 98); g.lineTo(64, 122); g.lineTo(76, 98); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.arc(64, 56, 43, 0, Math.PI * 2); g.fill();
      if (img) g.drawImage(img, 28, 20, 72, 72);
      // the green check: "ready to collect"
      g.fillStyle = '#3FAE4A'; g.strokeStyle = '#FFFFFF'; g.lineWidth = 4;
      g.beginPath(); g.arc(100, 24, 17, 0, Math.PI * 2); g.fill(); g.stroke();
      g.strokeStyle = '#FFFFFF'; g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(92, 24); g.lineTo(98, 30); g.lineTo(109, 17); g.stroke();
    }
    tex.needsUpdate = true;
  };
  draw(null);
  if (kind !== 'hungry') {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => draw(img);
    setIcon(img, icon, 128);
  }
  return tex;
}

/** The working ring: progress 0..1 in 16 steps (one texture per step, shared). */
const ringTex = new Map();
function ringTexture(step) {
  let t = ringTex.get(step);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.lineWidth = 9; g.lineCap = 'round';
  g.strokeStyle = 'rgba(255,248,236,0.9)';
  g.beginPath(); g.arc(32, 32, 22, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#6BBF4E';
  g.beginPath(); g.arc(32, 32, 22, -Math.PI / 2, -Math.PI / 2 + (step / 16) * Math.PI * 2); g.stroke();
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  ringTex.set(step, t);
  return t;
}

export function createAnimalsView(layers, overlay, toScreenM, { now: nowFn, covered = null } = {}) {
  void overlay;
  // D4: the name tags (a DOM layer of their own, #name-tags under the HUD), placed from update()
  const tags = createNameTags({ toScreenM: typeof toScreenM === 'function' ? toScreenM : () => ({ x: 0, y: 0, visible: false }) });
  const tagList = [];
  let now = nowFn || (() => Date.now());
  let state = null;
  let fx = null;
  let motion = 'full';
  let night = 0;
  let clock = 0;
  const focus = { x: 64, z: 64, dist: 55 };
  const group = new THREE.Group();
  group.name = 'animals';
  (layers.animals || layers.objects).add(group);

  /** id -> animal record */
  const animals = new Map();
  /** homeId -> { rect (world metres), spots, ids } */
  const homes = new Map();
  const coatCol = new THREE.Color();
  /** rigid instanced sets: key -> { mesh, cap, ids: [] } */
  const rigid = new Map();
  const shadowMat = new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI / 2);
  let shadows = null;
  let shadowCap = 0;
  const bubbleTex = new Map();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e3 = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const side = new THREE.Vector3();
  const wq = new THREE.Quaternion();
  let skinnedPick = 0;
  let skinnedMax = SKINNED_MAX;
  let needCount = 0;
  // RD-09 (QA wave 2): zoomed out (>= WIDE_DIST m) a pen shows ONE need bubble, not one per animal, and no progress rings
  const penShown = new Set();
  const spots = createNeedSpots({ toScreen: typeof toScreenM === 'function' ? toScreenM : null, covered });      // v2: whose the one bubble is

  // models load lazily per species; asked once per key, retried after a failure or before the manifest is in
  // (QA r3 R3-01: after 1, 2, 4 … 30 s or `online`; request() runs every frame and re-fetched on each while offline)
  const requested = new Set();
  const failed = new Map();        // key -> { n, at }: tries so far, the next try's earliest time
  function request(key) {
    if (!key || requested.has(key) || models.isReady(key) || !models.has(key)) return;
    const f = failed.get(key);
    if (f && performance.now() < f.at) return;
    requested.add(key);
    models.ready([key]).then(() => { failed.delete(key); }, () => {
      requested.delete(key);
      const n = (f?.n ?? 0) + 1;
      failed.set(key, { n, at: performance.now() + Math.min(30_000, 1000 * 2 ** (n - 1)) });
    });
  }
  globalThis.addEventListener?.('online', () => failed.clear());

  function keyFor(defId, baby, id = null) {
    const k = `animal:${defId}`;
    if (baby && models.has(`${k}:baby`)) return `${k}:baby`;
    if (!baby && id) { const v = variantKey(defId, id, (x) => models.has(x)); if (v) return v; }
    return models.has(k) ? k : null;
  }

  /**
   * (v2) What is drawn for this animal: `info` (its own or its baby model's manifest entry), `key` (the rigid key, with its
   * variant), `bounds`. Looked up when it changes and about once a second (a model that arrives, a mod), not every frame.
   */
  function lookOf(a, baby) {
    if (a.look && a.look.baby === baby && a.look.def === a.def && clock < a.look.until) return a.look;
    const own = `animal:${a.def}`;
    request(own);
    if (baby) request(`${own}:baby`);
    const k = keyFor(a.def, baby);
    const key = keyFor(a.def, baby, a.id);
    if (key) request(key);
    a.look = { baby, def: a.def, until: clock + 0.7 + unit(a.h) * 0.6, info: models.info(k || own) || {}, key, chick: baby && key === `${own}:baby`, bounds: models.boundsOf(k || own) };
    return a.look;
  }

  // -------------------------------------------------------------------------------------------------
  // homes: yard rects in world metres from the home object, its footprint and the model's yard
  function homeRecord(homeId) {
    const h = state && Object.hasOwn(state.farm.objects, homeId) ? state.farm.objects[homeId] : null;
    if (!h || !Number.isFinite(h.x)) return null;
    const def = defOf(h.def);
    // wave 4b (owner wish 3): a grown home's pen is t tiles bigger each way, and its own model's yard is where they roam
    const t = homeTier(h, def);
    const [w0, d0] = def && def.size ? def.size : [3, 3];
    const w = w0 + t; const d = d0 + t;
    const rot = h.rot || 0;
    const odd = rot % 2 === 1;
    const cx = (h.x + (odd ? d : w) / 2) * TILE_M;
    const cz = (h.z + (odd ? w : d) / 2) * TILE_M;
    const grown = t > 0 && models.has(`home:${h.def}:g${t}`) ? models.info(`home:${h.def}:g${t}`) : null;
    const info = grown || models.info(`home:${h.def}`);
    // (a grown home drawn stretched, without a model of its own: its base yard stretched the same way)
    const k = t > 0 && !grown ? [w / w0, d / d0] : null;
    const yard0 = info && info.yard ? info.yard : [-w + 0.5, -d + 0.5, w - 0.5, d - 0.5];
    const yard = k ? [yard0[0] * k[0], yard0[1] * k[1], yard0[2] * k[0], yard0[3] * k[1]] : yard0;
    const r = rotateRect(yard, rot);
    // the model's behaviour anchors (model metres, +z = the gate) turned with the home like rotateRect does
    const pt = (x, z) => { switch (((rot % 4) + 4) % 4) { case 1: return [z, -x]; case 2: return [-x, -z]; case 3: return [-z, x]; default: return [x, z]; } };
    const disc = (a) => { if (!a) return null; const [px, pz] = pt(a[0], a[1]); return { x: cx + px, z: cz + pz, r: a[2], y: a[3] ?? 0 }; };
    const hive = info && info.hive ? (() => { const [px, pz] = pt(info.hive[0], info.hive[2]); return { x: cx + px, y: info.hive[1], z: cz + pz }; })() : null;
    // wave 5: the house door hungry hens go in by (foot of the ramp, the sill, a point inside), world metres
    const dr = info && Array.isArray(info.door) && info.door.length >= 7 && !k ? info.door : null;
    const door = dr ? [[dr[0], dr[1], 0], [dr[2], dr[4], dr[3]], [dr[5], dr[6], dr[3]]].map(([x, z, y]) => { const [px, pz] = pt(x, z); return { x: cx + px, z: cz + pz, y }; }) : null;
    return { rect: [cx + r[0], cz + r[1], cx + r[2], cz + r[3]], cx, cz, rot, def: h.def, at: `${homeId} ${cx} ${cz} ${rot}`,
      water: disc(info && info.water), mud: disc(info && info.mud), dust: disc(info && info.dust), perches: (info && info.perches || []).map(disc), avoid: (info && info.avoid || []).map(disc),
      hive: hive || { x: cx, y: 0.45, z: cz }, door };
  }

  // bee forage within reach of the hives: decor with effect.forage, flower crops, flowering trees (world metres)
  let forage = [];
  function rebuildForage() {
    forage = [];
    if (!state) return;
    for (const o of Object.values(state.farm.objects)) {
      if (!Number.isFinite(o.x)) continue;
      const def = defOf(o.def);
      if (!def) continue;
      const crop = o.crop && cropOf(o.crop.def);
      const flowers = (def.effect && def.effect.forage > 0) || def.flowering || (crop && (crop.classes || []).includes('flower'));
      if (!flowers) continue;
      const [w, d] = def.size || [1, 1];
      const odd = (o.rot || 0) % 2 === 1;
      forage.push({ x: (o.x + (odd ? d : w) / 2) * TILE_M, z: (o.z + (odd ? w : d) / 2) * TILE_M });
    }
  }
  const BEE_REACH = 4 * TILE_M + 1;

  function rebuildHome(homeId) {
    const ids = [];
    for (const [id, o] of Object.entries(state.farm.objects)) if (o.home === homeId) ids.push(id);
    ids.sort();
    const rec = homeRecord(homeId);
    if (!rec) { homes.delete(homeId); return; }
    rec.ids = ids;
    rec.spots = yardSpots(rec.rect, Math.max(1, ids.length));
    homes.set(homeId, rec);
  }

  function syncAnimal(id) {
    const o = state && Object.hasOwn(state.farm.objects, id) ? state.farm.objects[id] : null;
    let a = animals.get(id);
    if (!o || typeof o.home !== 'string') {
      if (a) { dropSkinned(a); animals.delete(id); }
      return;
    }
    const def = defOf(o.def);
    if (!a) {
      a = { id, def: o.def, o, skin: null, x: 0, z: 0, face: 0, lean: 0, react: -10, jigAt: -10, hopPhase: 0, scale: 1, status: null, bubble: null, lastSeg: -1, leans: unit(hash32(id, 'lean')) < 0.5,
        h: hash32(id), hPeep: hash32(id, 'peep') % 1000, hPk: hash32(id, 'pk') % 1000, hBreath: (hash32(id, 'breath') % 628) / 100, hDab: hash32(id, 'dab') % 1000 };
      animals.set(id, a);
    }
    a.o = o;
    a.def = o.def;
    a.content = def || null;
  }

  function setState(s) {
    state = s;
    tags.setNames(s);
    homes.clear();
    rebuildForage();
    const homeIds = new Set();
    for (const [id, o] of Object.entries(s.farm.objects)) if (typeof o.home === 'string') homeIds.add(o.home);
    for (const h of homeIds) rebuildHome(h);
    for (const id of [...animals.keys()]) syncAnimal(id);
    for (const [id, o] of Object.entries(s.farm.objects)) if (typeof o.home === 'string') syncAnimal(id);
  }

  function sync(ids, topics, s) {
    state = s;
    if (topics && topics.has && topics.has('*')) { setState(s); return; }
    // D4: a name given (farm.names), a farmer's colour changed, an animal sold or moved
    if (topics && topics.has && (topics.has('names') || topics.has('players') || topics.has('objects') || topics.has('social'))) tags.setNames(s);
    const touchedHomes = new Set();
    for (const id of ids || []) {
      const o = Object.hasOwn(s.farm.objects, id) ? s.farm.objects[id] : null;
      const prev = animals.get(id);
      if (o && typeof o.home === 'string') touchedHomes.add(o.home);
      if (prev && prev.o && prev.o.home) touchedHomes.add(prev.o.home);
      // (a plot or a tree houses nobody: a drag over a field asked for a scan of the whole farm per plot, v2)
      const lives = o && !o.home && Number.isFinite(o.x) && o.def !== 'plot' && defOf(o.def)?.kind !== 'tree';
      if (homes.has(id) || lives) touchedHomes.add(id);
      syncAnimal(id);
    }
    for (const h of touchedHomes) rebuildHome(h);
    if (ids && ids.length) rebuildForage();
  }

  // -------------------------------------------------------------------------------------------------
  // skinned clones for the nearest animals
  function ensureSkinned(a) {
    const key = `animal:${a.def}`;
    const info = models.info(key);
    if (!info || info.kind !== 'skinned' || !models.isReady(key)) return false;
    const baby = animalStatus(a.o, now(), a.content).baby;
    const cid = coatId(a.o);
    // a baby that grew up, or a coat that changed (the Seasonal Track's coat put on), gets a fresh clone
    if (a.skin && (a.skin.baby !== baby || a.skin.coatId !== cid)) dropSkinned(a);
    if (a.skin) return true;
    const c = models.clone(key);
    if (!c) return false;
    const mixer = new THREE.AnimationMixer(c.object);
    const actions = {};
    for (const [name, clip] of c.clips) actions[name] = mixer.clipAction(clip);
    let head = null;
    const legs = [];
    c.object.traverse((x) => {
      if (!x.isBone) return;
      if (!head && x.name === (info.headBone || 'Head')) head = x; // i18n-ok: a GLB bone name, never shown
      // procedural walk for the hoppers (the source sheep has no walk clip): the four upper legs
      const m = /^(Front|Back)UpLeg([LR])$/.exec(x.name);
      if (m) legs.push({ bone: x, phase: (m[1] === 'Front') === (m[2] === 'L') ? 0 : Math.PI });
    });
    // a bred coat (wave 3): a material of its own whose coat patch recolours the coat vertices; else (RD-14) the
    // individual tint, a colour multiplier
    const cc = coatColors(a.def, cid);
    const coat0 = coatOf(a.def, a.id);
    const bt = baby && !cc ? BABY_TINT[a.def] : null;                  // wave 5: the bison calf's cinnamon coat
    const coat = bt ? [coat0[0] * bt[0], coat0[1] * bt[1], coat0[2] * bt[2]] : coat0;
    if (cc || coat[0] !== 1 || coat[1] !== 1 || coat[2] !== 1) {
      c.object.traverse((o) => {
        if (!o.isMesh) return;
        const tintMat = (mt) => {
          const m2 = mt.clone();
          if (cc) {
            m2.color.setRGB(1, 1, 1);
            wrapLighting(m2);
            coatPatchUniform(m2, { a: { value: new THREE.Color(...cc.a) }, b: { value: new THREE.Color(...cc.b) }, m: { value: cc.mode } });
          } else { m2.color.setRGB(coat[0], coat[1], coat[2]); wrapLighting(m2); }
          return m2;
        };
        o.material = Array.isArray(o.material) ? o.material.map(tintMat) : tintMat(o.material);
      });
    }
    // G4: the 2-tap shadow lookup on every material of the clone (idempotent per material; the shared ones included)
    c.object.traverse((o) => {
      if (!o.isMesh) return;
      for (const mt of Array.isArray(o.material) ? o.material : [o.material]) if (mt) addShaderPatch(mt, 'hh-shadow2', cheapShadows, shadowKernelKey);
    });
    nightLift(c.object);
    // a baby's own proportions (RD-15): its bones (BABY_BONES, set again every frame after the clip pose) and the feet
    // put back on the ground (shorter legs lift them)
    const babyBones = [];
    let ground = 0;
    if (baby && BABY_BONES[a.def]) {
      const bones = {};
      c.object.traverse((x) => { if (x.isBone) bones[x.name] = x; });
      const lowY = () => {
        c.object.updateMatrixWorld(true);
        let y = Infinity;
        c.object.traverse((o) => { if (o.isSkinnedMesh) { o.computeBoundingBox(); y = Math.min(y, o.boundingBox.clone().applyMatrix4(o.matrixWorld).min.y); } });
        return Number.isFinite(y) ? y : 0;
      };
      const y0 = lowY();
      for (const [name, k] of Object.entries(BABY_BONES[a.def])) {
        const b = bones[name];
        if (!b || name === (info.headBone || 'Head')) continue; // i18n-ok: a GLB bone name, never shown
        babyBones.push({ bone: b, base: b.scale.clone(), k });
        b.scale.multiplyScalar(k);
      }
      ground = y0 - lowY();
    }
    const holder = new THREE.Group();
    holder.add(c.object);
    group.add(holder);
    a.skin = { holder, object: c.object, mixer, actions, head, legs, base: null, clip: null, headScale: head ? head.scale.clone() : null,
      baby, coatId: cid, babyBones, ground, headK: baby ? (BABY_BONES[a.def]?.Head ?? 1.35) : ADULT_HEAD };
    return true;
  }

  function dropSkinned(a) {
    if (!a.skin) return;
    a.skin.mixer.stopAllAction();
    a.skin.holder.removeFromParent();
    a.skin = null;
  }

  function playClip(a, name, { scale = 1, once = false, fade = 0.25 } = {}) {
    const s = a.skin;
    if (!s) return;
    const act = s.actions[name] || s.actions.Idle;
    if (!act || (s.base === act && !once)) { if (act) act.timeScale = scale; return; }
    act.reset();
    act.timeScale = scale;
    act.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    act.clampWhenFinished = once;
    act.setEffectiveWeight(1).play();
    if (s.base && s.base !== act) s.base.crossFadeTo(act, fade, false);
    s.base = act;
    s.clip = name;
  }

  // -------------------------------------------------------------------------------------------------
  // rigid instanced sets (and blob shadows)
  function rigidSet(key) {
    let r = rigid.get(key);
    if (r) return r;
    const geo = models.geometryFor(key);
    if (!geo) return null;
    r = { key, geo, mesh: null, cap: 0, n: 0 };
    rigid.set(key, r);
    return r;
  }
  // the rigid animals' material: the shared look plus the per-instance coat (wave 3); one program for every species
  const rigidMat = coatPatchInstanced(models.createMaterial());
  rigidMat.name = 'hh-animal-rigid';
  addShaderPatch(rigidMat, 'hh-shadow2', cheapShadows, shadowKernelKey);     // G4: the 2-tap lookup like every other receiver
  const INSTANCED = ['iCoatA', 'iCoatB', 'iCoatM', 'iLie'];
  /** A geometry for an instanced set: the model's attributes (shared buffers) plus this set's instanced coat. */
  const lids = new Map();                              // the model's geometry -> its eyelids (lids.js), worked out once
  function instancedGeo(src, cap, key = '') {
    const g = new THREE.BufferGeometry();
    for (const [k, at] of Object.entries(src.attributes)) g.setAttribute(k, at);
    let lid = lids.get(src);
    if (!lid) { lid = lidOf(src, key); lids.set(src, lid); }
    g.setAttribute('aLid', lid);
    g.setIndex(src.index);
    g.boundingSphere = src.boundingSphere; g.boundingBox = src.boundingBox;
    g.setAttribute('iCoatA', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
    g.setAttribute('iCoatB', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
    g.setAttribute('iCoatM', new THREE.InstancedBufferAttribute(new Float32Array(cap), 1));
    g.setAttribute('iLie', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    for (const k of INSTANCED) g.getAttribute(k).setUsage(THREE.DynamicDrawUsage);
    return g;
  }
  function setCoatAt(r, i, cc) {
    const ga = r.mesh.geometry.getAttribute('iCoatA'); const gb = r.mesh.geometry.getAttribute('iCoatB'); const gm = r.mesh.geometry.getAttribute('iCoatM');
    if (cc) { ga.setXYZ(i, cc.a[0], cc.a[1], cc.a[2]); gb.setXYZ(i, cc.b[0], cc.b[1], cc.b[2]); gm.setX(i, cc.mode); } else gm.setX(i, 0);
  }
  function setLieAt(r, i, l, k, left = false) {
    if (l && k > 0) { r.lie.setXYZW(i, k, left ? -l[0] : l[0], l[1], l[2]); r.lies = true; } else if (r.laid) r.lie.setX(i, 0);
  }
  function ensureCap(r, n) {
    if (r.mesh && r.cap >= n) return;
    const cap = Math.max(16, 2 ** Math.ceil(Math.log2(Math.max(1, n))));
    const old = r.mesh;
    r.mesh = new THREE.InstancedMesh(instancedGeo(r.geo, cap, r.key), rigidMat, cap);
    r.lie = r.mesh.geometry.getAttribute('iLie');
    if (old) {
      // (v2) those already placed this frame move over: they blinked for a frame when a set grew
      r.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      if (old.instanceColor) { r.mesh.setColorAt(0, coatCol); r.mesh.instanceColor.array.set(old.instanceColor.array); }
      for (const k of INSTANCED) r.mesh.geometry.getAttribute(k).array.set(old.geometry.getAttribute(k).array);
      group.remove(old); old.geometry.dispose(); old.dispose();
    }
    r.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    r.mesh.frustumCulled = false;
    r.mesh.castShadow = false;
    group.add(r.mesh);
    r.cap = cap;
  }
  function ensureShadows(n) {
    if (shadows && shadowCap >= n) return;
    shadowCap = Math.max(32, 2 ** Math.ceil(Math.log2(Math.max(1, n))));
    if (shadows) { group.remove(shadows); shadows.dispose(); }
    shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, shadowCap);
    shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shadows.frustumCulled = false;
    shadows.renderOrder = 1;
    group.add(shadows);
  }

  // -------------------------------------------------------------------------------------------------
  function bubbleFor(a, kind, icon, ring = -1) {
    const want = kind ? `${kind}:${icon}` : null;
    if (a.bubbleKey === want) return;
    a.bubbleKey = want;
    if (!want) { if (a.bubble) a.bubble.visible = false; return; }
    let tex = kind === 'working' ? ringTexture(ring) : bubbleTex.get(want);
    if (!tex) { tex = bubbleTexture(icon, kind); bubbleTex.set(want, tex); }
    if (!a.bubble) {
      a.bubble = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false }));
      a.bubble.renderOrder = 15;
      a.bubble.center.set(0.5, 0);                  // grows up from its anchor over the head
      group.add(a.bubble);
    }
    a.bubble.material.map = tex;
    a.bubble.material.needsUpdate = true;
    a.bubble.visible = true;
  }

  function pet(id) {
    const a = animals.get(id);
    if (!a) return;
    a.react = clock;
    if (a.skin) playClip(a, a.skin.actions.React ? 'React' : 'Jump', { once: true, fade: 0.12 });
    if (fx) fx.play({ e: 'petted' }, new THREE.Vector3(a.x, 0, a.z));
  }

  function onEvent(ev, meta = {}) {
    void meta;
    if (ev && HORSE_SHOW_EVENTS.has(ev.e)) { horseShow(ev); return; }
    // the rules name no horse when a Show Ribbon is entered at the Fair: the horse show's entry trots the first adult
    // horse (lead, wave 3: the trot never started in the real game)
    if (ev && ev.e === 'fairEntered' && ev.item === 'show_ribbon' && isLive(featureOf('horse_show'))) { horseShow({}); return; }
    if (!ev || !ev.id) return;
    const a = animals.get(ev.id);
    if (!a) return;
    if (ev.e === 'petted') { a.react = clock; if (a.skin) playClip(a, a.skin.actions.React ? 'React' : 'Jump', { once: true, fade: 0.12 }); }
    if (ev.e === 'fed' || ev.e === 'tended') a.fedLocal = clock;
    if (ev.e === 'collected' || ev.e === 'tended') a.jigAt = clock + (ev.e === 'tended' ? 1.6 : 0);
    if (ev.e === 'placed' || ev.e === 'bought') a.jigAt = clock;
  }
  /** The horse show (wave 3): a horse entered (its id on the event) trots laps of its yard for SHOW_S seconds and gets
   *  its rosette at the end; without an id, the first adult horse on the farm shows. */
  function horseShow(ev) {
    let a = ev.id ? animals.get(ev.id) : null;
    if (!a || a.def !== 'horse') a = [...animals.values()].filter((x) => x.def === 'horse' && !(x.status && x.status.baby)).sort((x, y) => (x.id < y.id ? -1 : 1))[0];
    if (!a) return;
    a.show = { t0: clock, until: clock + SHOW_S };
    if (fx) setTimeout(() => { if (a.x !== undefined) fx.play({ e: 'prized', id: a.id }, new THREE.Vector3(a.x, 0, a.z)); }, SHOW_S * 1000);
  }

  // -------------------------------------------------------------------------------------------------
  /** Turn a bone about the animal's left-right axis (world), on top of the clip pose (a pig noses down). */
  function tiltBone(bone, face, angle) {
    if (!bone || !angle) return;
    bone.updateWorldMatrix(true, false);
    bone.getWorldQuaternion(wq);
    side.set(Math.cos(face), 0, -Math.sin(face));
    const axis = v.copy(side).applyQuaternion(wq.invert());
    bone.quaternion.multiply(q.setFromAxisAngle(axis, angle));
  }
  /** The body an animal takes up in its pen (herd.js), at x, z facing `face`, drawn at `scale`. */
  const sizes = new Map();                                     // def -> [width, length] of its model
  function bodyFor(a, x, z, face, scale) {
    let s = sizes.get(a.def);
    if (!s) {
      const b = models.boundsOf(`animal:${a.def}`);
      s = [b.max.x - b.min.x, b.max.z - b.min.z];
      if (models.info(`animal:${a.def}`)) sizes.set(a.def, s);
    }
    return bodyOf(x, z, face, s[0] * scale, s[1] * scale);
  }
  /** Big bodies keep muzzle and rump INSIDE the rails (V-08: 0.25 m put hindquarters through the fence); small ones may
   *  lean over a little. */
  const railMargin = (e) => (BIG_BODIES.has(e.a.def) || e.L > 0.7 ? -0.1 : 0.25);

  /** How far (m) an animal strolls from its spot in this yard. */
  const strollOf = (yard) => Math.min(3, Math.max(0.6, Math.min(yard[2] - yard[0], yard[3] - yard[1]) * 0.45));

  /** Where the animals of a home sleep, worked out once per herd (the manifest still loading: a guess, not kept). */
  function bedsOf(home) {
    if (home.beds) return home.beds;
    const list = home.ids.map((id) => animals.get(id)).filter(Boolean);
    const baby = list.map((a) => Boolean(a.status?.baby));
    const bodies = list.map((a, i) => bodyFor(a, 0, 0, 0, (baby[i] ? babyScale(a.def) : 1) * (SPECIES_SCALE[a.def] || 1)));
    const m = list.some((a, i) => BIG_BODIES.has(a.def) || bodies[i].L > 0.7) ? 0.1 : 0;
    const [x0, z0, x1, z1] = home.rect;
    const spots = bedSpots([x0 + m, z0 + m, x1 - m, z1 - m], bodies, (i, salt) => unit(hash32(list[i].id, salt)));
    const beds = new Map(list.map((a, i) => [a.id, spots[i]]));
    home.room = ownRoom(home.rect, bodies, strollOf(home.rect));
    if (list.every((a) => models.info(`animal:${a.def}`))) home.beds = beds;
    return beds;
  }

  /** S1.5: can any part of this pen be on the screen (its fence and the height of a horse, with room for a bubble)? */
  const SCREEN_ROOM = 90;                                      // CSS px round the view: a pen runs a moment before it shows
  // innerWidth is a forced-layout read (name-tags.js): asked for every pen in every frame it was a tenth of a sweep's
  // script time at CPU x4, because the HUD changes under the stroke. Kept from 'resize' (a turned phone fires it too)
  let W = 0; let H = 0;
  const measure = () => { W = globalThis.innerWidth; H = globalThis.innerHeight; };
  globalThis.addEventListener?.('resize', measure);
  function penOnScreen(home) {
    if (!(W > 0) || !(H > 0)) measure();
    if (!(W > 0) || !(H > 0) || typeof toScreenM !== 'function') return true;
    const [x0, z0, x1, z1] = home.rect;
    let l = Infinity; let r = -Infinity; let t = Infinity; let b = -Infinity; let behind = 0;
    for (let i = 0; i < 8; i++) {
      const at = toScreenM(i & 1 ? x1 + 1 : x0 - 1, i & 2 ? z1 + 1 : z0 - 1, i & 4 ? 3 : 0);
      if (at.behind) behind++;
      l = Math.min(l, at.x); r = Math.max(r, at.x); t = Math.min(t, at.y); b = Math.max(b, at.y);
    }
    // what lies behind the camera is mirrored onto the screen: a pen right behind it is out, one across it runs
    if (behind) return behind < 8;
    return r > -SCREEN_ROOM && l < W + SCREEN_ROOM && b > -SCREEN_ROOM && t < H + SCREEN_ROOM;
  }

  let rain = 0;
  let pensOn = 0;                    // pens on the screen (stats)
  const dirtAt = new Map();

  /**
   * Wave 5 (INDOOR): what a hen of a home with a door does about being hungry. null = its normal wander; { hidden: true } =
   * inside; { p, lift, scaleK } = walking in (local clock: from the moment this screen saw it turn hungry) or out (server
   * time: `outAt(fedAt)`, the same on both screens). `a.ioIn`: null | { t0, x, z } walking in | 'in'; `a.ioOut`: server
   * ms it steps out, or null.
   */
  function indoor(a, st, t, home, spot, yard, radius, speed) {
    const first = !a.ioSeen;
    a.ioSeen = true;
    const [foot, sill, inside] = home.door;
    if (st.hungry) {
      a.ioOut = null;
      if (a.ioIn === 'in') return { hidden: true };
      if (first || motion === 'still') {
        // a newcomer (bought or grown up a moment ago) looks round the yard first; any other hungry hen is simply inside
        const born = Math.max(Number.isFinite(a.o.placedAt) ? a.o.placedAt : -Infinity, Number.isFinite(a.o.adultAt) ? a.o.adultAt : -Infinity);
        if (motion === 'still' || !(t - born < INDOOR.newcomer)) { a.ioIn = 'in'; return { hidden: true }; }
        a.ioIn = { t0: clock + INDOOR.look, x: null, z: null };
      }
      if (!a.ioIn) a.ioIn = { t0: clock + 0.4, x: null, z: null };
      if (clock < a.ioIn.t0) return null;
      if (a.ioIn.x === null) { a.ioIn.x = a.x; a.ioIn.z = a.z; }
      const path = [{ x: a.ioIn.x, z: a.ioIn.z, y: 0 }, foot, sill, inside];
      const s = clock - a.ioIn.t0;
      const w = polyWalk(path, s, INDOOR.inSpeed);
      if (w.done) {
        a.ioIn = 'in';
        if (fx && motion === 'full' && Math.hypot(sill.x - focus.x, sill.z - focus.z) < 60) {
          fx.burst('feather', new THREE.Vector3(sill.x, sill.y + 0.25, sill.z), { n: 3, colors: ['#FFF8EC', '#E8C9A0'], speed: 0.5, up: 0.7, size: 0.12, grav: 0.4, life: 0.9, spread: 0.15, ambient: true });
        }
        return { hidden: true };
      }
      // the last steps through the door: into the dark of the house
      const rest = polyTime(path, INDOOR.inSpeed) - s;
      const k = Math.min(1, rest / INDOOR.pop);
      return { p: { x: w.x, z: w.z, walking: true, face: w.face, speed: INDOOR.inSpeed, phase: s, seg: -3, since: 0 }, lift: w.y, scaleK: 0.25 + 0.75 * k };
    }
    // fed: a hen that was in (or on its way in) comes out a little after its feed (server time)
    if (a.ioIn) { a.ioIn = null; a.ioOut = Number.isFinite(a.o.fedAt) && t - a.o.fedAt < 60_000 ? outAt(a.id, a.o.fedAt) : null; }
    if (!Number.isFinite(a.ioOut)) return null;
    const s = (t - a.ioOut) / 1000;
    if (s < 0) return { hidden: true };
    const path = [inside, sill, foot];
    const w = polyWalk(path, s, INDOOR.outSpeed);
    if (!w.done) {
      const k = Math.min(1, s / INDOOR.pop);
      return { p: { x: w.x, z: w.z, walking: true, face: w.face, speed: INDOOR.outSpeed, phase: s, seg: -4, since: 0 }, lift: w.y, scaleK: 0.25 + 0.75 * k };
    }
    // down the ramp: ease into its wander over `settle` seconds
    const s2 = s - polyTime(path, INDOOR.outSpeed);
    if (s2 >= INDOOR.settle) { a.ioOut = null; return null; }
    const wp = night > 0.5 ? { x: spot.x, z: spot.z } : wanderPose(a.id, t, spot, yard, { radius, speed });
    const u = s2 / INDOOR.settle; const e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    const d = Math.hypot(wp.x - foot.x, wp.z - foot.z);
    return { p: { x: foot.x + (wp.x - foot.x) * e, z: foot.z + (wp.z - foot.z) * e, walking: d > 0.1, face: d > 0.05 ? Math.atan2(wp.x - foot.x, wp.z - foot.z) : a.face,
      speed: d / INDOOR.settle, phase: s, seg: -4, since: 0 }, lift: 0, scaleK: 1 };
  }
  /**
   * v2: an animal never jumps. When what it does changes (dusk, dawn, a meal over, the show), it stands where it was drawn
   * and walks over to where it should be: `offX`/`offZ`, the way still to go, shrinks at a brisk walk. Lying down it
   * gets up first.
   */
  function walkOver(a, p, mode, speed, dt) {
    // (a new neighbour moves everybody's place in the pen: the same walk)
    const moved = a.mode === mode && (mode === 'go' || mode === 'bed') && Math.hypot(p.x - a.goX, p.z - a.goZ) > 1;
    a.goX = p.x; a.goZ = p.z;
    if (a.mode !== mode || moved) {
      const was = a.mode;
      a.mode = mode;
      a.offX = 0; a.offZ = 0;
      if (was !== undefined && motion !== 'still') { a.offX = a.x - p.x; a.offZ = a.z - p.z; a.pushX = 0; a.pushZ = 0; }
    }
    let d = Math.hypot(a.offX || 0, a.offZ || 0);
    if (!(d > 0)) return p;
    if ((a.lieK || 0) > 0.25) {                               // still getting up: it stays put while its walk goes on
      const x = a.x - (a.pushX || 0); const z = a.z - (a.pushZ || 0);         // (the push is added again below)
      a.offX = x - p.x; a.offZ = z - p.z;
      return { ...p, x, z, walking: false, face: a.face, since: 0 };
    }
    const step = Math.max(0.6, speed * 1.25) * (mode === 'show' ? 2.5 : 1) * dt;
    const k = Math.max(0, d - step) / d;
    a.offX *= k; a.offZ *= k;
    d *= k;
    if (d < 0.03) { a.offX = 0; a.offZ = 0; return p; }
    const x = p.x + a.offX; const z = p.z + a.offZ;
    const far = d > 0.12;
    return { ...p, x, z, walking: far || p.walking, face: far ? Math.atan2(-a.offX, -a.offZ) : p.face, speed: far ? Math.max(0.6, speed) : p.speed };
  }

  function update(dt) {
    clock += dt;
    if (!state || !animals.size) {
      for (const r of rigid.values()) if (r.mesh) r.mesh.count = 0;
      if (shadows) shadows.count = 0;
      return 0;
    }
    const t = now();
    const asleep = night > 0.5;
    // horses out with a rider stay out of the stable (the first adult horses by id, one per rider)
    let riders = 0; for (const on of RIDERS.values()) if (on) riders++;
    const ridden = new Set();
    if (riders) {
      const horses = [...animals.values()].filter((a) => a.def === 'horse' && !(a.status && a.status.baby)).map((a) => a.id).sort();
      for (const id of horses.slice(0, riders)) ridden.add(id);
    }
    pensOn = 0;
    for (const home of homes.values()) { home.on = penOnScreen(home); if (home.on) pensOn++; }
    // choose the skinned set: nearest to the camera focus, re-evaluated twice a second
    if (clock >= skinnedPick) {
      skinnedPick = clock + 0.5;
      // (v2: whoever sleeps needs no skeleton; one in a pen nobody sees keeps its own while the others leave room for it)
      const near = [...animals.values()].filter((a) => !ridden.has(a.id) && !a.lying && models.info(`animal:${a.def}`)?.kind === 'skinned')
        .filter((a) => homes.get(a.o.home)?.on || a.skin)
        .map((a) => ({ a, d: Math.hypot(a.x - focus.x, a.z - focus.z) - (a.skin ? 3 : 0) + (homes.get(a.o.home)?.on ? 0 : 1000) }))
        .filter((x) => x.d % 1000 < Math.max(30, focus.dist * 0.9))
        .sort((p, q2) => p.d - q2.d);
      const keep = new Set(near.slice(0, skinnedMax).map((x) => x.a.id));
      for (const a of animals.values()) {
        if (keep.has(a.id) && motion !== 'still') ensureSkinned(a); else dropSkinned(a);
      }
    }
    for (const r of rigid.values()) r.n = 0;
    let si = 0;
    needCount = 0;
    penShown.clear();
    ensureShadows(animals.size);
    let frame = 0;
    if (presses.size && presses.step(dt, () => {}, motion)) frame = 2;

    const fade = Math.max(0, 1 - dt * 1.5);
    // phase A: where everyone wants to be (deterministic poses), per pen
    const pens = new Map();
    for (const a of animals.values()) {
      a.drawn = false;
      const home = homes.get(a.o.home);
      if (!home) continue;
      const st = animalStatus(a.o, t, a.content);
      if (a.fedLocal && clock - a.fedLocal < 1.6) st.eating = true;
      a.status = st;
      a.homeRec = home;
      // S1.5: a pen nobody can see: its animals keep the place they had (fx and the camera ask for it) and only their
      // needs count; coming back, they are simply where they should be by then
      a.off = !home.on && a.placed;
      if (a.off) {
        a.p = null; a.mode = undefined; a.offX = 0; a.offZ = 0; a.pushX = 0; a.pushZ = 0; a.sleeps = undefined;
        a.ioSeen = false; a.ioIn = null; a.ioOut = null; a.cushY = 0; a.lieK = undefined; a.lying = false; a.turnAt = 0; a.pushed = undefined;
        if (a.skin) a.skin.holder.visible = false;
        const c = a.content;
        if ((st.ready && c?.product) || (st.hungry && c?.feed && !st.eating)) needCount++;
        continue;
      }
      if (a.def !== 'bee') a.placed = true;
      if (a.at !== home.at) { a.at = home.at; a.mode = undefined; a.pushed = undefined; a.offX = 0; a.offZ = 0; }   // the pen was moved, its animals with it
      if (a.def === 'bee' || ridden.has(a.id)) { if (ridden.has(a.id)) dropSkinned(a); continue; }
      const slot = Math.max(0, home.ids.indexOf(a.id));
      const spot = home.spots[slot] || { x: home.cx, z: home.cz };
      const { info } = lookOf(a, st.baby);
      a.info = info;
      const speed = (info.speed || 0.6) * (st.baby ? 1.2 : 1);
      const yard = home.rect;
      const radius = strollOf(yard);
      a.scale = (st.baby ? babyScale(a.def) : 1) * (st.ribbon ? 1.05 : 1) * (SPECIES_SCALE[a.def] || 1);
      // v2: dusk and dawn reach each animal a little later than the last one (the first look at a screen: at once)
      if (a.sleeps === undefined || motion === 'still') { a.sleeps = asleep; a.turnAt = 0; }
      else if (a.sleeps !== asleep) {
        if (!a.turnAt) a.turnAt = clock + unit(hash32(a.id, 'dusk')) * 4;
        if (clock >= a.turnAt) { a.sleeps = asleep; a.turnAt = 0; }
      } else a.turnAt = 0;
      const bed = a.sleeps ? bedsOf(home).get(a.id) ?? null : null;
      // wave 5: a hungry hen waits in the coop (INDOOR): hidden inside, or on its way in or out (no pen spacing then)
      const io = home.door && INDOOR_HUNGRY.has(a.def) && !st.baby ? indoor(a, st, t, home, bed ?? spot, yard, radius, speed) : null;
      a.hidden = Boolean(io && io.hidden);
      a.ioLift = io && io.lift ? io.lift : 0;
      a.ioScale = io && io.scaleK ? io.scaleK : 1;
      // (an inside hen stands half-way up the ramp for the coop's need cloud, fx and positionOf: in front of the door)
      if (a.hidden) { a.p = null; a.x = (home.door[0].x + home.door[1].x) / 2; a.z = (home.door[0].z + home.door[1].z) / 2; a.mode = undefined; continue; }
      if (io && io.p) { a.p = io.p; a.x = io.p.x; a.z = io.p.z; a.mode = undefined; continue; }
      let p;
      let mode = 'go';
      if (st.eating || (motion === 'still' && !bed)) {
        // where it stands (without the push of its neighbours, which phase B adds again)
        const at = a.x || a.z ? a : bed ?? spot; const k = at === a && a.mode === 'eat' ? 1 : 0;
        p = { x: at.x - k * (a.pushX || 0), z: at.z - k * (a.pushZ || 0), walking: false, face: a.x || a.z ? a.face : bed ? bed.face : a.face, speed: 0, phase: clock, seg: -1, since: 99 };
        mode = 'eat';
      } else if (bed) { p = { x: bed.x, z: bed.z, walking: false, face: bed.face, speed: 0, phase: clock, seg: -1, since: 99 }; mode = 'bed'; }
      else if (a.def === 'duck' && home.water) p = pondPose(a.id, t, spot, yard, home.water, { speed });
      else if (a.def === 'goat' && home.perches.length) p = climbPose(a.id, t, spot, yard, home.perches, { radius, speed });
      else if (DUST_ROLLERS.has(a.def)) p = dustPose(a.id, t, spot, yard, home.dust, home.perches, { radius, speed });
      else {
        p = wanderPose(a.id, t, spot, yard, { radius, speed });
        // (v2, glitch 7) long bodies in a shallow yard walk along it, not across each other
        if (home.shallow === undefined && models.info(`animal:${a.def}`)) home.shallow = shallowYard(yard, bodyFor(a, 0, 0, 0, SPECIES_SCALE[a.def] || 1).L);
        if (home.shallow) p = turnAlong(p, spot, yard);
        // in a full pen everybody keeps near a place of its own (17 cows in one barn's yard cannot walk past each other)
        const own = bedsOf(home).get(a.id);
        if (own && home.room < 1) p = shuffle(p, own, home.room);
      }
      // the horse show (wave 3): a horse entered trots laps of its yard while the show plays
      if (a.show && clock < a.show.until && !st.baby) {
        const [x0, z0, x1, z1] = yard;
        p = trotPose(clock, a.show.t0, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, rx: Math.max(0.6, (x1 - x0) * 0.32), rz: Math.max(0.6, (z1 - z0) * 0.32) });
        mode = 'show';
      } else if (a.show) a.show = null;
      p = walkOver(a, p, mode, speed, dt);
      a.p = p;
      a.reach = mode === 'show' || a.pushed === undefined || motion === 'still' ? Infinity : Math.max(1.5, speed * 2.4) * dt;
      let list = pens.get(home); if (!list) { list = []; pens.set(home, list); }
      // phase B goes on from last frame's answer; the push fades when nobody is in the way any more
      const keep = a.pushed === undefined ? 0 : mode === 'eat' || a.lieK > 0 ? 1 : fade;
      const e = bodyFor(a, p.x + (a.pushX || 0) * keep, p.z + (a.pushZ || 0) * keep, p.face, a.scale);
      e.a = a;
      e.fixed = a.lieK === 1;
      if (a.pushed === undefined) list.fresh = true;
      if (!(a.lieK === 1 && a.asleepAt === p.x)) list.awake = true;
      a.asleepAt = a.lieK === 1 ? p.x : NaN;
      e.free = mode !== 'bed' && (a.def === 'goat' || a.def === 'alpaca') && perchY(p.x, p.z, home.perches) > 0.05;
      list.push(e);
    }
    // phase B: nobody stands inside another, in the trough or through the fence (herd.js; one pass for all three, V1's
    // fence undid the spacing). Two rounds a frame are enough, since each frame goes on from the one before; the first
    // look at a pen solves it whole, and a pen that sleeps is not touched at all.
    const rounds = Math.max(2, Math.min(8, Math.ceil(dt * 90)));        // (a resting view draws less often: more of the way at a time)
    for (const [home, list] of pens) {
      if (list.awake || list.fresh) packBodies(list, home.avoid, home.rect, { margin: railMargin, rounds: list.fresh ? 12 : rounds, gap: 1.35 });
      for (const e of list) {
        const a = e.a;
        a.pushX = e.x - a.p.x; a.pushZ = e.z - a.p.z;
        a.pushed = true;
        // whatever moved it, it never covers more ground in a frame than its legs would
        const dx = a.p.x + a.pushX - a.x; const dz = a.p.z + a.pushZ - a.z;
        const far = Math.hypot(dx, dz); const go = far > a.reach ? a.reach / far : 1;
        a.x += dx * go; a.z += dz * go;
        // somebody shoved aside uses its legs too
        a.pace = a.reach === Infinity || !(dt > 0) ? 0 : (a.pace || 0) + (Math.min(2, (far * go) / dt) - (a.pace || 0)) * Math.min(1, dt * 6);
        // in its bed: there, and not shoved into somebody else's (it waits for them to settle, but not for ever)
        if (a.mode !== 'bed' || a.offX || a.offZ) { a.bedSince = clock; a.inBed = false; }
        else if (a.reach === Infinity || (far < 0.12 && (Math.hypot(a.pushX, a.pushZ) < 0.25 || clock - a.bedSince > 6))) a.inBed = true;
        const steps = !a.p.walking && a.mode !== 'eat' && a.pace > 0.3 && !a.inBed;
        if (e.face !== a.p.face || steps) a.p = { ...a.p, face: e.face, walking: a.p.walking || steps, speed: steps ? a.pace : a.p.speed };
      }
    }

    // phase C: draw (first, zoomed out: which animal of each pen carries the pen's bubble)
    // (ten times a second: it puts every animal on the screen once, and a bubble stays with its animal anyway)
    if (focus.dist < WIDE_DIST) needsIn = 0;
    else if ((needsIn -= dt) <= 0) { needsIn = 0.1; placeNeeds(ridden); }
    for (const a of animals.values()) {
      const home = a.homeRec;
      // wave 5: hens waiting in the coop: not drawn, but the coop shows one hungry cloud over its door for all of them
      if (home && a.hidden && !a.off && a.def !== 'bee' && !ridden.has(a.id)) {
        a.drawn = true;
        drawNeeds(a, t, (home.door[1].y || 0) + 0.6, () => { frame = Math.max(frame, 1); }, true);
        continue;
      }
      if (!home || a.off || a.def === 'bee' || ridden.has(a.id) || !a.p) continue;
      const st = a.status; const p = a.p; const info = a.info || {};
      const speed = info.speed || 0.6;
      a.face += (((((p.face - a.face) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * Math.min(1, dt * (a.ioScale < 1 || a.ioLift ? 12 : 6));
      if (p.walking) frame = Math.max(frame, 1);
      // v2 S5.5 (load lane): an animal whose model is still on its way draws nothing (no lone shadow or bubble), then grows in
      const key0 = a.skin ? null : keyFor(a.def, st.baby, a.id);
      if (key0 && models.has(key0) && !models.isReady(key0)) { request(key0); a.late = clock; continue; }
      const grown = a.late === undefined || motion !== 'full' ? 1 : Math.min(1, (clock - a.late) / ARRIVE.dur);
      if (grown < 1) frame = 2; else a.late = undefined;
      const scale = a.scale * (a.ioScale || 1) * (grown < 1 ? arriveScale(grown) : 1);
      // behaviours: afloat in the pond, up on a perch, rooting, wallowing in the mud
      const swim = a.def === 'duck' && home.water && Math.hypot(a.x - home.water.x, a.z - home.water.z) < home.water.r * 0.95;
      let lift = a.def === 'goat' || a.def === 'alpaca' ? perchY(a.x, a.z, home.perches) : 0;
      if (a.ioLift) lift = Math.max(lift, a.ioLift);
      const idle = !p.walking && !st.eating && !a.sleeps && motion !== 'still';
      // wave 3: an alpaca rolls in the dust patch, cushes (lies down, legs folded under) now and then, pronks when
      // playful; a sleepy animal lies down often (Nursery personalities)
      const pers = personalityOf(a.o);
      const bathe = DUST_ROLLERS.has(a.def) && idle && p.inDust && p.since > 0.4;
      const lie = idle && !bathe && p.since > 0.6 && cushes(a.def, a.id, p.seg, pers);
      const cushGoal = bathe || lie ? -0.42 * scale * (st.baby ? 0.8 : 1) : 0;
      a.cushY = (a.cushY || 0) + (cushGoal - (a.cushY || 0)) * Math.min(1, dt * 3);
      if (Math.abs(a.cushY - cushGoal) > 0.005) frame = Math.max(frame, 1);
      const hopK = pers ? PERSONALITY[pers].hop : a.def === 'alpaca' ? 0.12 : 0;
      const pronkT = idle && !lie && !bathe && hopK > 0 && unit(hash32(a.id, p.seg, 'pronk')) < hopK ? p.since - 0.2 : -1;
      const pronk = pronkT > 0 && pronkT < 0.55 ? Math.sin((pronkT / 0.55) * Math.PI) * 0.32 * scale : 0;
      // QA r1 L-03 (ap#4, F6a): an idle hop is ambient motion that travels, never the interactive frame: a 2 here started
      // the loop's 2 s 60 fps tail on every hop and kept an untouched farm at 24-43 renders/s (a pet or a jig below is
      // the player's doing and stays interactive)
      if (pronk) frame = Math.max(frame, WANT.MOVING);
      if (bathe) {
        lift -= 0.02;
        if (fx && motion === 'full' && clock >= (dirtAt.get(`${a.id}#dust`) ?? 0)) {
          dirtAt.set(`${a.id}#dust`, clock + 0.6);
          fx.burst('dust', new THREE.Vector3(a.x, 0.1, a.z), { n: 2, color: '#E6D4AC', speed: 0.6, up: 0.6, size: 0.45, sizeEnd: 0.9, grav: -0.02, life: 0.9, spread: 0.3, alpha: 0.55, ambient: true });
        }
      }
      // a golden coat glints now and then (ambient: never the interactive frame rate)
      if (fx && motion === 'full' && coatId(a.o) === 'golden' && clock >= (dirtAt.get(`${a.id}#gold`) ?? 0)) {
        dirtAt.set(`${a.id}#gold`, clock + 2.2 + (hash32(a.id, Math.floor(clock)) % 100) / 50);
        fx.burst('sparkle', new THREE.Vector3(a.x, 0.5 * scale + lift, a.z), { n: 2, colors: ['#FFF3C4', '#FFE27A'], speed: 0.5, up: 0.8, size: 0.28, grav: 0, life: 0.8, spread: 0.35 * scale, ambient: true });
      }
      const wallow = a.def === 'pig' && idle && home.mud && Math.hypot(a.x - home.mud.x, a.z - home.mud.z) < home.mud.r * 0.8;
      const rooting = a.def === 'pig' && idle && !wallow && p.since > 0.3 && p.since < 3.2 && unit(hash32(a.id, p.seg, 'root')) < 0.6;
      if (swim) lift = -0.11 * scale + Math.sin(clock * 2.2 + (a.h % 100) / 10) * 0.012;
      if (wallow) lift = -0.07;
      a.behave = swim ? 'swim' : wallow ? 'wallow' : rooting ? 'root' : bathe ? 'bathe' : lie ? 'cush' : pronk ? 'pronk' : p.trot ? 'trot' : lift > 0.2 ? 'perch' : null;
      // pet reaction: lean toward the hand, then settle (spring-ish decay)
      const sinceReact = clock - a.react;
      const lean = sinceReact < 1.2 ? Math.sin(Math.min(1, sinceReact / 0.25) * Math.PI / 2) * (1 - sinceReact / 1.2) * 0.25 : 0;
      // happy jig: two 250 ms hops after eating / collecting
      const sinceJig = clock - a.jigAt;
      const jig = sinceJig >= 0 && sinceJig < 0.5 ? Math.abs(Math.sin((sinceJig / 0.25) * Math.PI)) * 0.25 : 0;
      if (sinceReact < 1.2 || (sinceJig >= 0 && sinceJig < 0.6)) frame = 2;
      // v2: asleep in its bed it lies down, and breathes; up again for a meal, a hand, the morning
      const how = lieOf(a.def, st.baby);
      const toBed = a.sleeps && a.inBed && !p.walking && !swim && how && sinceReact > 1.4 && !(sinceJig >= 0 && sinceJig < 0.6) && lift < 0.05;
      const lieGoal = toBed ? 1 : 0;
      if (a.lieK === undefined || motion === 'still') a.lieK = lieGoal;
      else if (a.lieK !== lieGoal) {
        a.lieK = lieGoal ? Math.min(1, a.lieK + dt / LIE_S) : Math.max(0, a.lieK - dt / LIE_S);
        frame = Math.max(frame, WANT.MOVING);
      }
      const lieK = ease01(a.lieK);
      a.lying = a.lieK > 0;
      if (a.lying && a.skin && rigidSet(`animal:${a.def}`)) dropSkinned(a);      // its rigid twin does the folding
      const breath = a.lying && motion !== 'still' ? Math.sin(clock * 1.5 + a.hBreath) * lieK : 0;
      const squ = presses.size ? presses.k(a.id) : 0;
      const squH = 1 - 0.1 * squ; const squW = 1 + 0.05 * squ;
      const isHopper = !!info.hop;
      const wallowRoll = wallow ? 1.15 : bathe ? Math.sin(clock * 1.6 + (a.h % 10)) * 1.05 : 0;
      if (a.skin) {
        const s = a.skin;
        s.holder.visible = true;
        const trotBob = p.trot && motion !== 'still' ? Math.abs(Math.sin(clock * 9)) * 0.06 : 0;
        s.holder.position.set(a.x, jig + lift + s.ground * scale + (a.cushY || 0) + pronk + trotBob, a.z);
        s.holder.rotation.set(0, a.face, lean + wallowRoll);
        s.holder.scale.set(scale * squW, scale * squH, scale * squW);
        // hoppers walk on a procedural leg swing over their idle (visual-22: a sheep walks, it does not jump)
        const legWalk = isHopper && s.legs.length === 4 && !s.actions.Walk;
        if (sinceReact < 0.05) { /* clip already started by pet() */ } else if (st.eating) playClip(a, 'Eat');
        else if (p.trot) playClip(a, 'Walk', { scale: 1.9 });                     // the show trot: a quick, high-stepping walk
        else if (p.walking) playClip(a, legWalk ? 'Idle' : isHopper ? 'Jump' : 'Walk', { scale: isHopper ? (legWalk ? 0.6 : 1.1) : Math.max(0.7, Math.min(1.6, p.speed / Math.max(0.2, speed) * 0.9)) });
        else if (a.sleeps || lie || bathe) playClip(a, s.actions.Graze ? 'Graze' : 'Idle', { scale: 0.35 });
        else if (pronk && s.actions.Jump) playClip(a, 'Jump', { scale: 1.3 });
        else if (!s.base || s.clip === 'Walk' || s.clip === 'Jump' || s.clip === 'Eat' || p.seg !== a.lastSeg) {
          // horses: the plain idle and grazing (their Idle2 throws the head; it read as rearing in a still); a nursery
          // personality has its own idle set and tempo (sleepy grazes slowly, playful fidgets, grumpy tosses its head)
          const pp = pers ? PERSONALITY[pers] : null;
          const idles = (pp ? pp.idles : a.def === 'horse' ? ['Idle', 'Graze'] : ['Idle', 'Idle2', 'Graze']).filter((n) => s.actions[n]);
          playClip(a, idles[hash32(a.id, p.seg) % idles.length] || 'Idle', { scale: pp ? pp.scale : 1 });
        }
        a.lastSeg = p.seg;
        for (const l of s.legs) if (l.pre) { l.bone.quaternion.copy(l.pre); l.pre = null; }   // undo last frame's swing
        if (s.headPre) { s.head.quaternion.copy(s.headPre); s.headPre = null; }
        s.mixer.update(motion === 'still' ? 0 : dt * (Math.hypot(a.x - focus.x, a.z - focus.z) > 45 ? 0.5 : 1));
        // babies: a bigger head ratio (visual-ux-juice §3.7); adults a touch bigger too (RD-14, QA wave 2: cuter, rounder
        // farm animals), applied after the clip pose
        if (s.head && s.headScale) s.head.scale.copy(s.headScale).multiplyScalar(s.headK);
        for (const bb of s.babyBones) bb.bone.scale.copy(bb.base).multiplyScalar(bb.k);
        if (isHopper && s.legs.length === 4 && !s.actions.Walk && p.walking && motion !== 'still') {
          s.walkPh = (s.walkPh || 0) + dt * 9 * Math.max(0.6, p.speed / Math.max(0.2, speed));
          s.holder.updateMatrixWorld(true);
          side.set(Math.cos(a.face), 0, -Math.sin(a.face));      // the animal's left-right axis (it faces +Z)
          for (const l of s.legs) {
            l.bone.getWorldQuaternion(wq);
            const axis = v.copy(side).applyQuaternion(wq.invert());
            l.pre = l.bone.quaternion.clone();
            l.bone.quaternion.multiply(q.setFromAxisAngle(axis, Math.sin(s.walkPh + l.phase) * 0.5));
          }
          s.holder.position.y += Math.abs(Math.sin(s.walkPh)) * 0.03;
        }
        // the show trot: the head carried high and proud
        if (p.trot && s.head) { s.holder.updateMatrixWorld(true); s.headPre = s.headPre || s.head.quaternion.clone(); tiltBone(s.head, a.face, -0.3); }
        // a rooting pig noses into the ground, bobbing
        if (rooting && s.head) { s.holder.updateMatrixWorld(true); s.headPre = s.head.quaternion.clone(); tiltBone(s.head, a.face, 0.55 + Math.sin(clock * 14) * 0.12); }
        if (motion !== 'still') frame = Math.max(frame, 1);
      } else {
        const { key, chick } = lookOf(a, st.baby);
        const r = key ? rigidSet(key) : null;
        if (r) {
          // procedural motion: walking bob + waddle roll, idle pecks (birds) or slow head-low grazing tilt
          const ph = clock * (p.walking ? 9 : 1) + (a.h % 100) / 16;
          let bob = 0; let roll = 0; let pitch = 0;
          if (swim) {
            // afloat: no waddle, a slow rock and an occasional dabble (head under, tail up)
            roll = Math.sin(clock * 1.7 + (a.h % 50)) * 0.05;
            const dab = (clock + a.hDab / 200) % 7;
            if (!p.walking && dab < 0.9) pitch = Math.sin((dab / 0.9) * Math.PI) * 1.1;
          } else if (p.walking) {
            // a chick scurries in little hops
            bob = isHopper ? Math.abs(Math.sin(ph * 0.6)) * 0.18 : chick ? Math.abs(Math.sin(ph * 0.8)) * 0.07 : Math.abs(Math.sin(ph)) * 0.04;
            roll = Math.sin(ph) * (info.kind === 'rigid' ? 0.14 : 0.04);
          } else if (!a.sleeps && chick) {
            // a chick's idle: now and then a peep (a double hop, beak up), else a quick peck at the straw
            const pp = (clock + a.hPeep / 250) % 3.1;
            if (pp < 0.5) { bob = Math.abs(Math.sin((pp / 0.25) * Math.PI)) * 0.06; pitch = -0.32 * Math.sin((pp / 0.5) * Math.PI); }
            else if (pp > 1.8 && pp < 2.1) pitch = Math.sin(((pp - 1.8) / 0.3) * Math.PI) * 0.6;
          } else if (!a.sleeps) {
            const pk = (clock + a.hPk / 333) % 2.2;
            if (info.kind === 'rigid' && pk < 0.35) pitch = Math.sin((pk / 0.35) * Math.PI) * 0.55;
            if (st.eating) pitch = 0.4 + Math.sin(clock * 12) * 0.12;
            if (rooting) pitch = 0.32 + Math.sin(clock * 14) * 0.06;
          }
          // (a rabbit is modelled sitting: it only settles a little lower)
          const sy = (a.sleeps && !how ? 0.88 : 1) * (1 + breath * 0.045);
          e3.set(pitch, a.face, roll + lean + wallowRoll, 'YXZ');
          q.setFromEuler(e3);
          v.set(a.x, bob + jig + lift + (a.cushY || 0) + pronk, a.z);
          sc.set(scale * (1 + breath * 0.03) * squW, scale * sy * squH, scale * squW);
          m4.compose(v, q, sc);
          ensureCap(r, r.n + 1);
          setLieAt(r, r.n, how, lieK, a.leans);
          const cc = coatColors(a.def, coatId(a.o));
          const coat = cc ? [1, 1, 1] : coatOf(a.def, a.id);
          const bt = st.baby && !cc ? BABY_TINT[a.def] : null;            // wave 5: the bison calf's cinnamon coat
          if (bt) coatCol.setRGB(coat[0] * bt[0], coat[1] * bt[1], coat[2] * bt[2]); else coatCol.setRGB(coat[0], coat[1], coat[2]);
          r.mesh.setColorAt(r.n, coatCol);
          setCoatAt(r, r.n, cc);
          r.mesh.setMatrixAt(r.n++, m4);
          // (zoomed out nobody sees it breathe: a quiet night draws nothing then)
          if (motion !== 'still' && (p.walking || !a.sleeps || focus.dist < WIDE_DIST)) frame = Math.max(frame, 1);
        }
      }
      // dirt from a rooting snout, ripples behind a swimming duck (ambient: never the interactive rate)
      if (fx && motion === 'full' && (rooting || (swim && p.walking))) {
        const due = dirtAt.get(a.id) ?? 0;
        if (clock >= due) {
          dirtAt.set(a.id, clock + (rooting ? 0.45 : 0.85));
          const b0 = models.boundsOf(`animal:${a.def}`); const reach = (b0.max.z - b0.min.z) * 0.5 * scale;
          if (rooting) fx.burst('dirt', new THREE.Vector3(a.x + Math.sin(a.face) * reach, 0.02, a.z + Math.cos(a.face) * reach),
            { n: 3, color: '#7A5233', speed: 0.7, up: 1.3, size: 0.09, grav: 0.9, life: 0.5, y: 0.05, spread: 0.08, ambient: true });
          else fx.burst('ring', new THREE.Vector3(a.x, 0.07, a.z), { n: 1, color: '#E4F4FF', speed: 0, up: 0, size: 0.12, sizeEnd: 0.9, grav: 0, spin: 0, life: 1.1,
            y: 0.0, spread: 0, alpha: 0.5, ambient: true, flat: true, additive: false });
        }
      }
      a.drawn = true;
      // shadow (none under a swimmer: the water is its shadow)
      // the baby's own model (the chick) sizes its shadow and its bubble height, else the grown-up's
      const b = lookOf(a, st.baby).bounds;
      if (!swim) {
        const len = Math.max(0.5, Math.max(b.max.x - b.min.x, b.max.z - b.min.z)) * scale * 1.1;
        e3.set(0, a.face, 0); q.setFromEuler(e3);
        m4.compose(v.set(a.x, 0.02 + Math.max(0, lift), a.z), q, sc.set(len * 0.62, 1, len * (jig ? 0.8 : 1)));
        shadows.setMatrixAt(si++, m4);
      }
      // needs: product bubble (120 BPM bob), hungry thought cloud, or the working ring
      a.drop = lieDrop(how, lieK) * scale;
      drawNeeds(a, t, Math.max(0.6, b.max.y * scale - a.drop) + 0.12 + Math.max(0, lift), () => { frame = Math.max(frame, 1); });
    }

    // bees: each colony is a little cloud round its hive, plus foragers shuttling to the flowers in reach
    for (const a of animals.values()) {
      if (a.def !== 'bee' || !a.homeRec) continue;
      const home = a.homeRec; const st = a.status;
      a.x = home.hive.x; a.z = home.hive.z;
      a.placed = true;
      if (a.off) continue;
      a.drawn = true;
      drawNeeds(a, t, (home.hive.y || 0.45) + 1.05, () => { frame = Math.max(frame, 1); });
      if (asleep || rain > 0.3 || motion === 'still') continue;
      request('animal:bee');
      const r = rigidSet('animal:bee');
      if (!r) continue;
      const near = forage.filter((f) => Math.hypot(f.x - home.hive.x, f.z - home.hive.z) < BEE_REACH)
        .sort((f1, f2) => Math.hypot(f1.x - home.hive.x, f1.z - home.hive.z) - Math.hypot(f2.x - home.hive.x, f2.z - home.hive.z));
      const n = st.ready ? BEES.ready : BEES.swarm;
      const tt = t / 1000; const seed = a.h % 997;
      // a bee is 10 cm: drawn bigger the farther the camera, so the swarm reads as a buzz of dots at every zoom
      const beeScale = Math.min(BEES.scale, Math.max(0.9, focus.dist * 0.036));
      for (let j = 0; j < n + (near.length ? BEES.foragers : 0); j++) {
        const forager = j >= n;
        const bp = beePose(home.hive, j, tt, { forage: forager ? near[(j - n) % near.length] : null, forager, seed });
        e3.set(0, bp.face, Math.sin(tt * 30 + j) * 0.25, 'YXZ'); q.setFromEuler(e3);
        m4.compose(v.set(bp.x, bp.y, bp.z), q, sc.setScalar(beeScale));
        ensureCap(r, r.n + 1);
        setCoatAt(r, r.n, null);
        setLieAt(r, r.n, null, 0);
        r.mesh.setMatrixAt(r.n++, m4);
      }
      frame = Math.max(frame, 1);
    }
    for (const r of rigid.values()) {
      if (!r.mesh) continue;
      r.mesh.count = r.n;
      r.mesh.instanceMatrix.needsUpdate = true;
      if (r.mesh.instanceColor) r.mesh.instanceColor.needsUpdate = true;
      for (const k of ['iCoatA', 'iCoatB', 'iCoatM']) { const at = r.mesh.geometry.getAttribute(k); if (at) at.needsUpdate = true; }
      // (by day nobody lies: nothing to send)
      if (r.lies || r.laid) r.lie.needsUpdate = true;
      if (r.laid && !r.lies) r.lie.array.fill(0);
      r.laid = r.lies; r.lies = false;
    }
    // hide the bubbles of animals that were not drawn this frame (out riding)
    for (const a of animals.values()) if (!a.drawn && a.bubble && a.bubble.visible) { a.bubble.visible = false; a.bubbleKey = null; }
    shadows.count = si;
    shadows.instanceMatrix.needsUpdate = true;
    // D4: the name tags over the named animals that are drawn (their head height: the model's top x its scale). Nothing
    // is gathered while no tag can show; the records are reused (no allocation per frame), and the gathering counts
    // in the tags' own per-frame cost (`since`).
    if (tags.has && state.farm.names && !tags.idle(focus.dist)) {
      const since = performance.now();
      let n = 0;
      for (const id in state.farm.names) {
        const a = animals.get(id);
        if (!a || a.drawn === false || a.hidden || !Number.isFinite(a.x)) continue;
        const inf = a.info || models.info(keyFor(a.def, Boolean(a.status && a.status.baby)) || `animal:${a.def}`);
        const top = inf?.max?.[1] ?? 1;
        const rec = tagList[n] ?? (tagList[n] = { id: '', home: null, x: 0, z: 0, y: 0 });
        rec.id = id;
        rec.home = a.o?.home ?? null;
        rec.x = a.x;
        rec.z = a.z;
        rec.y = top * (a.scale || 1) + 0.3 + (a.ioLift || 0) - (a.drop || 0);
        // L2-08: above its own need bubble (measured here: screen px per metre up and across, at the animal)
        if (a.bubble && a.bubble.visible && a.bubbleSz > 0) {
          const s0 = toScreenM(a.x, a.z, a.bubbleH);
          const up = s0.y - toScreenM(a.x, a.z, a.bubbleH + 1).y;
          const k = Math.hypot(toScreenM(a.x + 1, a.z, a.bubbleH).x - s0.x, toScreenM(a.x, a.z + 1, a.bubbleH).x - s0.x);
          rec.y = tagFoot(rec.y, a.bubbleH, a.bubbleSz, up, k);
        }
        n++;
      }
      tags.frame(tagList, { dist: focus.dist, n, since });
    }
    return frame;
  }

  const presses = createPressFeel();             // v2 (S10): the animal under the finger gives

  /** What an animal asks for on its bubble: 'ready', 'hungry' or null. */
  function needOf(a) {
    const st = a.status; const c = a.content;
    return st.ready && c && c.product ? 'ready' : st.hungry && c && c.feed && !st.eating ? 'hungry' : null;
  }
  const penAt = { id: '', cx: 0, cz: 0 }; let needsIn = 0;          // (s until the bubbles' places are looked at again)
  function placeNeeds(ridden) {
    spots.begin();
    for (const a of animals.values()) {
      const home = a.homeRec;
      if (!home || a.off || a.def === 'bee' || !a.o.home || ridden.has(a.id) || !(a.hidden || a.p)) continue;
      const kind = needOf(a);
      if (!kind) continue;
      penAt.id = a.o.home; penAt.cx = (home.rect[0] + home.rect[2]) / 2; penAt.cz = (home.rect[1] + home.rect[3]) / 2;
      spots.add(penAt, kind, a.id, a.x, a.z);
    }
    spots.settle(34);
  }
  /** The need bubble over an animal (or over a hive) at height h. */
  function drawNeeds(a, t, h, wantFrame, pen = false) {
    const st = a.status;
    const product = a.content && a.content.product;
    const feed = a.content && a.content.feed;
    let kind = needOf(a);
    let side = 0;
    if (kind) needCount++;
    const wide = focus.dist >= WIDE_DIST;
    if (kind && wide && a.o.home && a.def !== 'bee') {
      if (spots.holds(a.o.home, kind, a.id)) side = spots.side(a.o.home, kind); else kind = null;
    } else if (kind && (wide || pen) && a.o.home) {
      const pk = `${a.o.home}|${kind}`;
      if (penShown.has(pk)) kind = null; else penShown.add(pk);
    }
    let ring = -1;
    if (!kind && !wide && st.producing && Number.isFinite(a.o.fedAt) && Number.isFinite(a.o.readyAt) && a.o.readyAt > a.o.fedAt) {
      ring = Math.max(0, Math.min(16, Math.floor(((t - a.o.fedAt) / (a.o.readyAt - a.o.fedAt)) * 16)));
      kind = 'working';
    }
    bubbleFor(a, kind, kind === 'ready' ? product : kind === 'working' ? `ring${ring}` : feed, ring);
    if (a.bubble && a.bubble.visible) {
      const bob = kind === 'ready' && motion === 'full';
      const bobY = bob ? Math.abs(Math.sin(WORLD.uTime.value * Math.PI * 2)) * BUBBLE_BOB : 0;
      a.bubble.material.depthTest = !wide;           // (from close by it belongs to the one animal: behind a roof it hides with it)
      a.bubble.position.set(a.x, h + bobY, a.z);
      a.bubble.center.x = 0.5 - side * 0.56;
      const sz = bubbleSize(BUBBLE_PX[kind], focus.dist);
      a.bubble.scale.set(sz, sz, sz);
      a.bubbleH = h;                                 // (the name tag stands above it: L2-08)
      a.bubbleSz = sz;
      if (bob) wantFrame();
    }
  }

  return {
    setNow(fn) { now = fn; },
    setState,
    sync,
    update,
    /** D4: the name tags module (hover / open / stats). */
    nameTags() { return tags; },
    setFocus(x, z, dist = focus.dist) { focus.x = x; focus.z = z; focus.dist = dist; },
    /** v2 (S10): this animal is under the finger now (null: none). */
    press(id) { presses.press(id !== null && animals.has(id) ? id : null); },
    positionOf(id) { const a = animals.get(id); return a ? new THREE.Vector3(a.x, 0, a.z) : null; },
    pickables() {
      const out = [];
      for (const a of animals.values()) {
        if (a.drawn === false || a.hidden) continue;      // out riding, or a hen waiting in the coop (wave 5)
        const baby = Boolean(a.status && a.status.baby);
        const b = models.boundsOf(keyFor(a.def, baby) || `animal:${a.def}`);
        const s = (baby ? babyScale(a.def) : 1) * (SPECIES_SCALE[a.def] || 1);
        out.push({ id: a.id, x: a.x, z: a.z, r: Math.max(0.4, (b.max.z - b.min.z) * 0.5 * s), h: Math.max(0.5, b.max.y * s - (a.drop || 0)) });
      }
      for (const [pid, p] of PET_PICKS) out.push({ id: `pet:${pid}`, pet: pid, x: p.x, z: p.z, r: p.r, h: p.h, asleep: Boolean(p.asleep) });
      return out;
    },
    onEvent,
    pet,
    needs() { return needCount; },
    warmup() {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(8), transparent: true, depthWrite: false, fog: false }));
      sp.visible = false;
      group.add(sp);
      // the rigid animals' coat material (an instanced program of its own)
      const box3 = new THREE.BoxGeometry(0.1, 0.1, 0.1);
      box3.setAttribute('color', new THREE.BufferAttribute(new Float32Array(box3.getAttribute('position').count * 3).fill(1), 3));
      box3.setAttribute('_coat', new THREE.BufferAttribute(new Float32Array(box3.getAttribute('position').count * 3), 3));
      const im = new THREE.InstancedMesh(instancedGeo(box3, 1), rigidMat, 1);
      im.setColorAt(0, coatCol.setRGB(1, 1, 1));
      im.visible = false;
      group.add(im);
      return [sp, im];
    },
    setFx(f) { fx = f; },
    setMotion(m) { motion = m === 'still' || m === 'reduced' ? m : 'full'; },
    setSkinnedMax(n) {
      const v = Number.isFinite(n) ? Math.max(0, Math.min(SKINNED_MAX, Math.round(n))) : SKINNED_MAX;
      if (v !== skinnedMax) { skinnedMax = v; skinnedPick = 0; }
    },
    setNight(k) { night = Math.max(0, Math.min(1, k || 0)); },
    setWeather(k) { rain = Math.max(0, Math.min(1, k || 0)); },
    stats() {
      let sk = 0;
      for (const a of animals.values()) if (a.skin) sk++;
      let off = 0;
      for (const a of animals.values()) if (a.off) off++;
      return { animals: animals.size, skinned: sk, rigid: animals.size - sk, tags: tags.stats(), pens: homes.size, pensOn, off };
    },
    /** Dev / lab: what each animal is doing ({ id, def, x, z, clip, skinned, status, behaviour }). */
    debug() {
      return [...animals.values()].map((a) => ({ id: a.id, def: a.def, x: +a.x.toFixed(2), z: +a.z.toFixed(2), clip: a.skin ? a.skin.clip : null,
        skinned: !!a.skin, status: a.status, behaviour: a.lying ? 'sleep' : a.behave || null, lie: +(a.lieK || 0).toFixed(2), off: Boolean(a.off), face: a.face, scale: a.scale }));
    },
    dispose() {
      for (const a of animals.values()) { dropSkinned(a); if (a.bubble) a.bubble.material.dispose(); }
      for (const r of rigid.values()) if (r.mesh) r.mesh.dispose();
      if (shadows) shadows.dispose();
      group.removeFromParent();
    },
  };
}
