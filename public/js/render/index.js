// Render facade (FROZEN CONTRACT, tech-architecture §11.3). The client (main.js, controller, ui) talks to
// the 3D world ONLY through `view`. The render lanes rebuild everything behind it; the method names,
// arguments and return shapes below stay stable. Units: rule TILES at this boundary (floats allowed for
// presence); metres only inside render/ (TILE_M).
//
//   view.init(canvas, { quality?, now, overlay, covered? }) -> Promise<void>   (covered: the boot's painting hides the
//                                       canvas; the frame loop rests until the first view's models are in, or view.uncover())
//        quality: 'high'|'medium'|'low'|'auto' (default 'high'; a remembered auto-settled tier wins over the
//        default); now(): estimated server epoch ms (ClockSync); overlay: a DOM element above the canvas
//   view.setState(state, { me })      after every welcome: (re)build everything from the replicated state
//   view.sync(ids, topics)            after each store 'change': re-read only these object ids / topics
//   view.pick(ndc) -> { kind: 'object'|'tile', id?, x, z, px, pz, land?, expansion? } | null
//        ndc: {x, y} in [-1, 1]; x/z: integer tile; px/pz: float tile of the ground hit (cursor presence).
//        Tall objects (buildings, trees, homes) and animals are hit by their 3D shape first.
//        On tiles: land 'owned' | 'sale' | 'wild'; expansion = the live expansion for sale under the cursor.
//        A pick also moves MY hand of wind (crops part around the cursor) and the hover lift.
//   view.ghost.show(defId, rot) / view.ghost.hide() / view.ghost.update(tile {x,z}, valid, reason, blockerId?)
//   view.partner.update(rows, ts)     presence rows [pid, x, z, f, a, cx, cz, rts, tool, hop]; each row is
//        interpolated on its own server time rts (ts = the batch time, a fallback); hop 1 = snap + poof.
//        The partner's cursor (cx, cz) is the second hand of wind.
//   view.partner.ghost(pid, g|null)   the partner's build ghost { def, x, z, rot }
//   view.partner.online(pid, bool)    peer join/leave (offline partners are hidden)
//   view.partner.pose(pid) -> {x, z, f, a} | null
//   view.me.update(pose {x, z, f, a}) my own avatar, drawn at its true position immediately
//   view.fx.play(event, worldPos?, { by, local }?)  feedback for a domain event ({ e: 'harvested', id, ... });
//        when worldPos (tiles {x, z}) is omitted the view uses event.id's object; by/local tell own actions
//        from the partner's (party feedback)
//   view.focus(x, z)                  ease the camera to a tile (500 ms)
//   view.camera.rotate(+1|-1) / view.camera.pan(right, forward) [tiles] / view.camera.zoom(factor, ndc?) /
//        view.camera.get()            zoom(factor, ndc) keeps the ground point under ndc in place
//   view.invalidate()                 request a frame (render-on-demand)
//   view.onFrame(fn(dt, now)) -> unsubscribe   per rendered frame (client-core uses it for avatar walking)
//   view.toScreen(x, z, y = 0) -> { x, y, visible }   tile -> CSS px (DOM overlays)
//   view.stats() -> { fps, calls, triangles, tier, mode, objects, shadowRenders, weather, phase, ... }
//   view.highlight(tiles: Array<[x, z]>, style?)        drag-paint brush preview; style 'brush' | 'valid' |
//        'invalid' | 'harvest' | 'water' | '#hex'; [] clears
//   view.grid(visible: boolean)                         build mode: the grid fades in (250 ms)
//   view.objects.hidden(id, hidden: boolean)            move mode: hide the original while its ghost moves
//   view.setQuality('high'|'medium'|'low'|'auto'|'eco') / view.setMotion('full'|'reduced'|'still') /
//   view.setDayCycle('cycle'|'day'|'real')
//   view.capture() -> Promise<Blob|null>                photo mode (P): one frame at twice the resolution
// Additive (render-world, wave 1):
//   view.animals / view.avatars       render-life's views (emote, ping, highFive, pet ... for the controller)
//   view.interact()                   input happened: render the very next frame, then 60 fps for the 2 s tail
//   view.emote(pid, kind) / view.ping(pid, x, z) / view.highFive(pidA, pidB?) / view.pet(id)   social shortcuts
//   view.setWeather(kind | null)      dev / look-dev override ('rain', 'sunny', 'cloudy', 'windy')
//   view.setClock(ms | null)          dev / look-dev: show the sky of another moment (null = live)
//   view.setSeason(name | null)       dev / look-dev: 'spring' | 'summer' | 'autumn' | 'winter' (null = the calendar)
// Additive (render fixer, QA wave 1):
//   view.pick(ndc).note               the note pinned to the picked tile (a paper slip in the author's colour), if any
//   quality 'auto' (init/setQuality)  follows the GPU (timer queries), boots high unless two sessions settled lower;
//                                     an explicit 'high' | 'medium' | 'low' is honoured as asked
//   the sky's day/night runs from state.meta.createdAt (render/daynight.js skyClock): a new farm opens in morning
//   light; Golden Hour (farm.coop.golden) warms the ground, the sky and a soft vignette for its window
// Additive (render-world, wave 2: M1b):
//   view.setTool(toolId)              the tool in hand: the water pins show in full only with the Watering Can (a thirsty
//                                     field otherwise shows one small summary drop and dry soil)
//   view.pick(ndc).place / .placeArgs a tile pick on a LIVE world place: 'fair' | 'barge' | 'town' | 'restoration' (args
//                                     { id: projectId }); the controller opens that panel
//   the world places (render/world-state.js reads the M1b state): the river jetty and Captain Reed's barge (docks Monday
//   06:00, casts off Sunday 20:00, loaded crates on deck), the County Fair grounds (the medal pennant, Sunday fireworks),
//   the Hollow Village (Town Project landmarks, lit at night), the three Restoration sites (greenhouse, water mill, Stone
//   Bridge; the Hollow Meadow joins the farm), giant crops on their 3 x 3 bed, decor-set glow while placing a set piece,
//   Farm Beauty ambience (butterflies, wild flowers, sparkles grow with the score)
// Additive (render lane, mobile wave):
//   a device profile (renderer.js deviceProfile: 'desktop' | 'phone' | 'tablet') picked at init from the pointer, the
//   screen, deviceMemory and the GPU name: phones cap the pixel ratio at 1.5 (tablets 2), draw no shadow map (soft blob
//   shadows painted into the ground's footprint AO instead, ground.setBlobShadows), keep fewer tufts, particles, distant
//   trees, birds, butterflies and skinned animals, pull the zoom bands in, and never refresh shadows mid-pan; a hidden page
//   draws nothing. A desktop is unchanged.
//   touch framing (camera.js framingFor): a finger-sized default zoom, a steeper look on portrait screens, the ground scale
//   kept when the device turns, pan bounds that keep the farm in view
//   view.camera.fling(vxTiles, vzTiles)   the camera target's release velocity (world tiles/s) after a touch pan: the
//        camera glides on and eases out, stops at the land's edge, and stops for any finger, pan, zoom, turn or focus
//        (the controller measures the velocity and owns the gesture, and lifts the build ghost above the finger itself)
//   view.camera.get().fov                 the vertical FOV the camera renders with (degrees)
//   touch picking: view.pick(ndc) on a finger finds the object within ~10-16 CSS px when the exact point is bare owned
//   ground (px/pz stay the finger's own point; fences, paths and plain decor are no finger targets); the hover lift
//   and the wind of the hand settle when the finger lifts
//   view.setPointer('touch' | 'mouse' | 'pen')   optional: the input lane may state the pointer kind (the view also
//   watches pointer events itself); view.touch -> { radii } the finger rings
//   resize and orientation without a reload (ResizeObserver, visualViewport, orientationchange, a DPR change); a lost
//   WebGL context pauses the loop and resumes when the browser restores it (a reload is the last resort, at most one
//   every two minutes, after 10 visible seconds without a restore)
//   view.setInsets({ top, right, bottom, left } | null)   CSS px of each edge the HUD covers (ui.layout.insets()): view.focus
//        puts its point in the middle of the free part of the screen
//   view.stats() adds { profile, gpu, pixelRatio, buffer, contextLost, glides }
// Additive (render-world, wave 3: M2):
//   the M2 land (render/land-features.js): each expansion from Bee Glade on reveals its feature beside its parcel (the
//   Willow Pond with its fishing dock, the riding track and horse-show ring, the picnic clearing, the olive terraces,
//   the red maple ridge and its lookout, Sunset Hill's crest, the goat rocks, the oak edge, the ribbon shelf) and its
//   own ground (clover, poppies, pebbles, maple leaves, mushrooms); the village's Town Projects 5-24 and the Festival
//   Pavilion's tiers; Restoration 4-6 on the farm (the Orchard Pond's windpump, the Fair Grounds, Grandma's
//   farmhouse); Grandma's visit (her taxi at the gate, then one stroll stop an hour: porch, field, orchard, barnyard,
//   bench; the parlour and the nights in the room); the decor Fishing Dock's own little pool
//   view.pick(ndc).place adds 'fishing' (the Willow Pond's dock) and 'horseshow' (the Stable Paddock's ring)
//   view.interior                     the farmhouse interior (render/interior-view.js), a scene of its own:
//     .live() -> bool                 Restoration 6 is done (the room can be entered)
//     .enter() -> Promise<void>       draw the room instead of the farm (the farm's DOM labels hide); .exit(); .active
//     .pick(ndc) -> { kind: 'floor', x, z, inside } | { kind: 'item', id, def, cell? } | { kind: 'spot', id, item?, cell? }
//                   | { kind: 'wall', wall: 'back' | 'left', at, cell? } | null      (content INTERIOR: 1 m cells, wall slots)
//                                     spots: door (leave), fire, memory_wall, window (the shell's fixed pieces; `item` = the
//                                     rules id), grandma (her visit); `cell` = the floor cell under the pointer
//     .ghost(defId | null, { x, z, rot } | { wall, at } | null, valid?)   the furniture placement preview
//     .setPresent(pids)               who is inside (default: only me)   .toScreen(x, y, z) metres -> CSS px
//     while inside, view.pick returns null and view.camera.rotate / zoom turn and zoom the room's camera
// Additive (render lane, wave 4: the owners' wish list 2026-10-04):
//   view.camera.orbit(dYawRad, dPitchRad)   wish H: turn the view freely and tilt it (30-85 degrees, near top-down);
//   view.camera.resetOrbit()                back to the nearest quarter turn and the zoom's own pitch (eased)
//        view.camera.get() adds { pitch, tilt, tilted }; the yaw and tilt are remembered per device (hh.camera)
//   view.objects.doors(id, open = true) -> boolean   wish 8: the Barn's doors swing open (and shut again by themselves
//        after 8 s, or on doors(id, false)); false when the object has no doors
//   view.pick(ndc).weed                     wish F: an owned tile whose wild tufts (weeds) the Hand can pull; view.weedAt(x, z)
//   view.pick(ndc).asleep                   wish 4: a pet pick while it sleeps (late dusk to dawn, at its Dog House /
//        Cat Basket, else the farmhouse steps, with a 💤)
//   view.stats() adds { rain, rainStrength, wet, puddle, rainbow, nightLights } (wave 5: and frogs { frogs, visible, puddles })   the shower (0..1; strength: a drizzle
//        ~0.45, a downpour 1, gusting), the ground's wetness and puddles, a rainbow after some showers; the lamps lit
//   view.setWeather('rainbow')              look-dev: the sky just after a shower, with its rainbow
//   upgrade tiers (wish E, objects[id].up) draw `<key>:<tier>`; pet breeds (wish 6, players[pid].pet.breed) their own
//   model; Fertilizer (wish 2, crop.fert) a rich green-gold loam and a fuller crop; the Rabbit Hutch and rabbits
//   (wish 3); lamps, lanterns and lit windows light the night (wish 11); the rain (wish 12); bird baths (wish 10)
// Additive (render lane, wave 4b: the owners' wish list 2026-10-05):
//   view.pick(ndc).crate                    wish 1: a landed balloon loot crate (an object pick; also by its tile) the
//        controller opens (rules openCrate {id}); render/crates-view.js draws its fall from the balloon under a parachute
//        (server time: both screens), its hop, and on crateOpened the shake, the lid, the loot's flights (`auto`: a poof)
//   homes grow (wish 3): a grown home draws `home:<id>:g<t>` over the rules' objFootprint (picking, the ground, animals'
//        yards, a moved home's ghost: view.ghost.show reads the hidden original's size by itself)
//   trees age (wish 4): the age stage's size (content TREE_AGE), a spring and a leaf burst on treeAged
//   relics (wish 2): the Golden Sprinkler's turning head and water, the Growth Totem's breath, the Rainbow Tree, the Golden
//        Barn's cupola; wateredAll / farmhandDone gather the per-crop / per-animal events of their moment into one wave;
//        timeTurned swirls over each workshop; a blue ribbon while the farm owns the Lucky Clover adds its clover
//   bird baths (wish 6): visitors come now and then, sip, bathe, shake and fly off (render/birdbath-view.js)
// Wave 5 (the owners' wish lists of 2026-10-05; render lane, all additive):
//   frogs (list 1 #3): frogs by the river, the Willow Pond, duck ponds, bird baths and koi ponds, more at dusk, in the
//        lawn's puddles after a rain; one instanced draw, the motion in the shader (render/frogs-view.js); never picked
//   hungry hens wait in the coop (list 1 #4, animals-view INDOOR); a pet told to stay home keeps to its Dog House (list 2
//        #3, avatars-view stayAt, rules `players[pid].pet.stay`); land sold by the big parcel (list 2 #4): one sign per
//        parcel, `view.pick()` adds `parcel` on a piece of a parcel for sale, an old parcel's features show once its
//        land is owned (world-state ownedLand); bison, quail, the spices and the Spice Mill: models and icons
//   view.portrait(spec) -> Promise<url|null>   (hud lane, render/portrait.js): a farmer's portrait drawn with this renderer
// Release 1.0 (render-look, additive; rel-render-look.md): view.ready({ timeoutMs }) -> Promise<{ reason, ms }> (G12:
//   the first view's models loaded and drawn); view.on('ripened', fn({ id, crop, pos, screen })) -> off (G11a);
//   view.pulse(tiles | null) (P-05); view.fx.float(pos, text, opts) (P-07); pick().gift; ?stats=1 (G14);
//   stats() adds { ready, placeholders, halos, home } (home: QA r2 I2-C1, the farmhouse and barn in view still tan; null
//   with neither in view)
import * as THREE from 'three';
import { TILE_M } from '../../../shared/content/config.js';
import { defOf, levelFromXp } from '../../../shared/content/index.js';
import { footprint, spawnAt } from '../../../shared/rules/grid.js';
import { seasonOf } from '../../../shared/rules/calendar.js';
import { createRenderer, startLoop, noteAutoTier, applyTier, createAutoTier, createIntervalTier, createGpuTimer, QUALITY, LOOP, WANT,
  qualityOf, deviceProfile, bootTier, gpuName, warmupCompile, fallShown, SHADOW_INTENSITY, PHONE_SHADOW_TAPS, GRADE } from './renderer.js';
import { createScene, buildBackdrop } from './scene.js';
import { createCamera, openingView, wholeField, fitMove, OPEN_YARD, CAM } from './camera.js';
import { createGround, addOcclusionFade, cheapShadows, shadowKernelKey, SHADOW_KERNEL, SHADOW_WIDE, SHADOW_SOFT, OCCLUSION, GROUND_BOOT } from './ground.js';
import { createObjectsView, homeTier, treeScale, createRings } from './objects-view.js';
import { createPicker, pickNear, TOUCH_PICK } from './picking.js';
import { createGhost } from './ghost.js';
import { createBadges } from './badges.js';
import { createLod } from './lod.js';
import { createBatch, hidePlaceholders } from './instancing.js';
import { paceTurns, firstTurns, lifted as turnsLifted, turnsWaiting } from './turns.js';
import { createDayNight, shadowIntensity, shadowSpread } from './daynight.js';
import { createLookLadder, createPace, loadLook, saveLook } from './look-ladder.js';
import { createWeather, setWeatherSource } from './weather.js';
import { weatherAt as rulesWeatherAt } from '../../../shared/rules/time.js';
import { updateTweens, isAnimating } from './tweens.js';
import { WORLD, SEASON_INDEX, cursors, addSway, addFoliageTint } from './world-uniforms.js';
import { models, LOOK, addShaderPatch, LAMP_N, LAMP_R } from './models.js';
import { initIcons } from './icons.js';
import { pending as assetsPending, linkWait } from './assets.js';
import { createAvatarsView } from './avatars-view.js';
import { createAnimalsView } from './animals-view.js';
import { underHud } from './need-spots.js';
import { createFx } from './fx.js';
import { createStage, rollOut, WAVE } from './stage.js';
import { createAmbientLife } from './ambient-life.js';
import { skyClock } from './daynight.js';
import { createRiver } from './river.js';
import { createBargeView } from './barge-view.js';
import { createFair } from './fair-view.js';
import { createYard } from './yard-view.js';
import { yardLayout } from './yard-layout.js';
import { createTown } from './town-view.js';
import { createRestoration } from './restoration-view.js';
import { createLandFeatures, dockSeats } from './land-features.js';
import { createInterior } from './interior-view.js';
import { createGrandmaVisit } from './grandma-view.js';
import * as worldState from './world-state.js';
import { createBirdBaths } from './birdbath-view.js';
import { createCrates } from './crates-view.js';
import { createGiftView } from './gift-view.js';
import { createFrogs } from './frogs-view.js';
import { drawPortrait } from './portrait.js';
import { createReadyGate } from './ready.js';
/** The home buildings' model keys (QA r2 I2-C1): 'building:farmhouse', 'building:barn:3' ... */
const HOME_KEY = /^(?:building|missing):(farmhouse|barn)(:|$)/;    // R3-01: missing: = no manifest yet

// The rules own the weather (rain waters crops, GDD §5.10): the sky draws exactly what the rules decide, including a
// new farm's sunny first hours (the rules read the farm's creation time, shared/rules/time.js FRESH_SUNNY_HOURS).
setWeatherSource((seed, hour) => rulesWeatherAt(seed, hour, R?.state?.meta?.createdAt));

let R = null;            // internals, created by init()
let dirty = true;
// v2 S5: the boot's painting covers the canvas (view.init's `covered`): nothing is drawn under it but the odd frame that
// brings the shaders and textures in while the main thread is idle, until the first view's models are in (uncover)
let covered = false;
let coverT = null;               // the idle callback (or timer) of the next covered frame
const idleSoon = (fn) => (typeof requestIdleCallback === 'function' ? { idle: requestIdleCallback(fn) } : { timer: setTimeout(fn, 60) });
/** Under the painting, the first drawn frame of the farm waits this long for the models (a warm boot has them by then). */
const COVER_FRAME_MS = 600;
/** The boot's painting waits for the home, the fields, my farmer and everything this near them (centres, metres: nothing
 *  may appear within 6 m of the farmer, and a wide building's centre lies ~3 m behind its wall). */
const CLOSE_M = 9;
/** After the painting, an object still without its model shows its tan box after this long, when the link keeps it: a file that
 *  is here and waits for a slow processor comes soon, and its spot stays empty until it grows in (QA R-2). */
const ARRIVE_MAX_MS = 4000;
/** While the last models arrive the static shadow map is drawn again at most this often. */
const ARRIVE_SHADOW_MS = 250;
const cancelIdle = (h) => { if (h?.idle !== undefined) cancelIdleCallback(h.idle); if (h?.timer !== undefined) clearTimeout(h.timer); };
// release 1.0 (render-look): the first reveal's gate (G12) and the facade's event listeners (G11a), made before init so a
// caller can wait or subscribe at any time
const gate = createReadyGate();
const ripenSubs = new Set();
const frameFns = new Set();
const v3 = new THREE.Vector3();
const BASE_WIND = WORLD.uWind.value;
const TREE_EVENTS = new Set(['picked', 'shaken', 'treeHarvested', 'chopped']);
// wave 4b: the per-target events a mass action emits, and the action's own event that closes the moment
const MASS_EACH = new Set(['watered', 'fed', 'collected']);
/** The machines that drive (render/machines-view.js). */
const MACHINE_KEYS = Object.freeze({ tractor: 1, feedcart: 1, foreman: 1, shaker: 1 });
const MASS_HEADS = new Set(['wateredAll', 'farmhandDone']);
/** How long the farm-wide reads may wait for a finger (ms; view.hurry). */
const LATE_MS = 700;
/** What a frame gives to things whose moment has come (ms), `n` at a time: a new level ripens a whole field (QA 0-11). What is
 *  `late` ms over its moment shows whatever it costs. */
const SHOW = Object.freeze({ ms: 4, n: 4, late: 300 });
/** The farmhouse as the first view frames it (metres round its middle; the snow and the steps with it). */
const HOUSE = Object.freeze({ half: 3.3, top: 6.6 });

function toScreenM(mx, mz, my = 0) {
  if (!R) return { x: 0, y: 0, visible: false, behind: false };
  v3.set(mx, my, mz).project(R.cam.camera);
  const r = R.rect;
  return { x: (v3.x * 0.5 + 0.5) * r.width + r.left, y: (-v3.y * 0.5 + 0.5) * r.height + r.top, visible: v3.z < 1 && Math.abs(v3.x) <= 1.1 && Math.abs(v3.y) <= 1.1, behind: v3.z >= 1 };
}

/** The files that hold these model keys, each once, in the keys' order. */
const filesOf = (keys) => [...new Set(keys.map((k) => models.info(k)?.file).filter(Boolean))];

const call = (obj, name, ...args) => (obj && typeof obj[name] === 'function' ? obj[name](...args) : undefined);

function goldenWindow(state, now) {
  const f = state && state.farm;
  // rules-goals keeps the window in farm.coop.golden = { from, until }
  const g = f && (f.coop?.golden || f.buffs?.goldenHour || f.goldenHour);
  if (!g || typeof g !== 'object') return 0;
  const from = Number.isFinite(g.from) ? g.from : Number.isFinite(g.at) ? g.at : -Infinity;
  const until = Number.isFinite(g.until) ? g.until : Number.isFinite(g.endsAt) ? g.endsAt : -Infinity;
  if (now < from || now > until) return 0;
  // 20 s fades at both ends
  return Math.min(1, (now - from) / 20000, (until - now) / 20000);
}

/** Half-size (m) of the shadow box for a camera distance (pure, tested): it covers the visible ground (RD-13). */
export function shadowHalf(dist) {
  return Math.min(75, Math.max(24, 0.52 * dist + 9));
}

/** G4: a phone's 1024 map covers just its own view (`reach`: metres to the farthest ground corner), so its texels stay
 *  small; a desktop keeps shadowHalf (RD-13). Pure (tested). */
export function shadowHalfFor(dist, { kind = 'desktop', reach = null } = {}) {
  if (kind === 'desktop' || !Number.isFinite(reach)) return shadowHalf(dist);
  return Math.min(shadowHalf(dist), Math.max(16, reach * 1.04));
}

/** QA r3 R3-02: under a low sun each shadow texel lies longer on the ground: 4 taps spread with it (x sin 45 / sin el,
 *  1-2); 2 taps would only split, so they fade to 0.6 below 30 degrees instead. -> { radiusK, intensity }. Pure. */
export function shadowSoftness(el, taps = 4) {
  const s = Math.sin(Math.max(1, Math.min(90, el)) * Math.PI / 180);
  if (taps === 4) return { radiusK: Math.max(1, Math.min(2, Math.SQRT1_2 / s)), intensity: SHADOW_INTENSITY };
  const t = Math.max(0, Math.min(1, (30 - el) / 10));
  return { radiusK: 1, intensity: SHADOW_INTENSITY - 0.2 * t * t * (3 - 2 * t) };
}

/** QA r4 R4-01: the shadow radius (texels): the R3-02 spread, from the base up to the kernel's maxRadius. Pure. */
export function shadowRadiusFor(base, el, kernel = SHADOW_KERNEL) {
  return Math.max(base, Math.min(kernel.maxRadius ?? Infinity, base * shadowSoftness(el, kernel.taps).radiusK));
}

/** G10: the rainbow never crosses the farm's own land (a per-pixel fade, depth-tested, `marginM` round the land). */
export const RAINBOW = Object.freeze({ depthTest: true, farmFade: true, marginM: 6 });
/**
 * QA r1 R-04 (owner wish 12): where the rainbow stands on screen. G10 keeps it off the farm's own land, and on a big farm
 * that land fills most of the view (the old arc in the middle of the view faded out entirely): the arc goes where the
 * view shows land the farm does not own (the woods beyond it), its crown in the top half. Screen units: x in
 * [-aspect, aspect], y in [-1, 1] (round circles); `freeAt(x, y)` = the ground behind that point is not the farm's.
 * Returns the circle { cx, cy, r } (the arc is its upper half, the band 0.88-1 r) or null when no arc fits. Pure (tested).
 */
export function rainbowArc(freeAt, aspect = 16 / 9) {
  let best = null;
  for (const r of [0.45, 0.65, 0.9, 1.25, 1.7, 2.1]) {
    for (const top of [0.95, 0.75, 0.55]) {
      for (let i = 0; i <= 8; i++) {
        const cx = -aspect + (2 * aspect * i) / 8; const cy = top - r;
        let vis = 0; let free = 0;
        for (let k = 0; k < 24; k++) {
          const a = Math.PI * (0.12 + 0.76 * (k + 0.5) / 24);     // the part of the half circle the end fade leaves
          const x = cx + Math.cos(a) * r * 0.94; const y = cy + Math.sin(a) * r * 0.94;
          if (Math.abs(x) > aspect || Math.abs(y) > 1) continue;
          vis++; if (freeAt(x, y)) free++;
        }
        // the longest stretch over free land; the part over the farm fades out per pixel, so the arc rises from behind the
        // farm's edge like a rainbow behind a tree line (a little weight against it, so the free part wins)
        const score = r * (free - 0.25 * (vis - free));
        if (free >= 6 && (!best || score > best.score)) best = { cx, cy, r, score };
      }
    }
  }
  return best && { cx: best.cx, cy: best.cy, r: best.r };
}
/** Two rainbow places read as the same arc (screen circle within 5 % of its radius): no cross-fade. */
const samePlace = (a, b) => Boolean(a && b) && Math.abs(a.r - b.r) <= 0.05 * a.r && Math.hypot(a.cx - b.cx, a.cy - b.cy) <= 0.05 * a.r;

/** G1 (graphics#2): blob shadows wherever there is no shadow map (every profile), none where there is. Pure. */
export function blobShadowDir(castShadow, sunDir) {
  return castShadow ? null : sunDir;
}

/** The environment a device profile is read from (mobile wave). */
function readEnv() {
  const mm = (q) => { try { return typeof matchMedia === 'function' && matchMedia(q).matches; } catch { return false; } };
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const scr = typeof screen !== 'undefined' ? screen : {};
  return { coarse: mm('(pointer: coarse)'), fine: mm('(any-pointer: fine)'), touchPoints: nav.maxTouchPoints || 0,
    w: scr.width || (typeof innerWidth === 'number' ? innerWidth : 1366), h: scr.height || (typeof innerHeight === 'number' ? innerHeight : 768),
    memory: Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : null, cores: Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : null };
}

/** The zoom-band distance (mobile wave): a touch screen's distance in desktop terms (the same ground scale on a
 *  768 px tall view), pulled in by the profile's lodK; a desktop uses the camera distance as before. Pure (tested). */
export function lodDistance(dist, { kind = 'desktop', lodK = 1, cssH = 768 } = {}) {
  if (kind === 'desktop' || !(cssH > 0)) return dist;
  return (dist * (768 / cssH)) / (lodK || 1);
}

/** A ring hit a finger may snap to (mobile wave): not a fence, a path or plain decor (a tap beside them walks). */
function fingerTarget(q) {
  if (q.kind !== 'object') return true;
  const o = R && R.state && R.state.farm.objects[q.id];
  const d = o ? defOf(o.def) : null;
  if (!d) return true;
  return d.kind !== 'decor' || d.effect?.seats !== undefined;      // a bench is a seat: tap beside it to sit
}

export const view = {
  async init(canvas, { quality = 'high', now = () => Date.now(), overlay = document.body, covered: hidden = false } = {}) {
    if (hidden) { paceTurns(true); hidePlaceholders(true); }     // v2 S5.5: see _firstModels
    // R3-01: a lost manifest (assets.js warns) is asked for again by models.js; _lateManifest re-syncs when it comes
    try { await models.init(); } catch { /* said by assets.js */ }
    initIcons().catch(() => {});
    // 'auto' boots high unless two sessions in a row settled lower (MSAA can only be chosen now); an explicit
    // tier (?quality=high|medium|low, a slow partner PC) is respected as asked (performance-09)
    // mobile wave: a touch device gets a profile (phone / tablet) and boots no higher than its GPU allows; the GPU name
    // needs a context, so the first guess (MSAA is chosen at creation) comes from the screen and memory alone
    const env = readEnv();
    let profile = deviceProfile(env);
    const tierName = QUALITY[quality] ? quality : bootTier('auto', profile);
    const dev = typeof location !== 'undefined' && /[?&]dev(=1)?(&|$)/.test(location.search);
    // look-dev only (a ?dev build): ?preview=M2 draws a later milestone's land and places before the content flips; the
    // game never sets it, so nothing unsupported is reachable
    const preview = dev ? /[?&]preview=(M1b|M2|M3)(&|$)/.exec(location.search) : null;
    if (preview) {
      const order = ['M1a', 'M1b', 'M2', 'M3'];
      const upto = order.indexOf(preview[1]);
      worldState.setLivePredicate((d) => !d || !d.m || order.indexOf(d.m) <= upto);
    }
    const { renderer, tier: tier0 } = createRenderer(canvas, tierName, { dev, kind: profile.kind });
    const gpu = gpuName(renderer);
    if (profile.kind !== 'desktop') profile = deviceProfile({ ...env, gpu });
    const tier = QUALITY[quality] ? tier0 : bootTier('auto', profile);
    // R3-02: the shadow taps, before any program compiles
    SHADOW_KERNEL.taps = profile.kind === 'desktop' ? 4 : PHONE_SHADOW_TAPS;
    // R4-01: the desktop's wide lookup (ground.js SHADOW_WIDE)
    Object.assign(SHADOW_KERNEL, profile.kind === 'desktop' ? SHADOW_WIDE : SHADOW_SOFT);
    // version 2 (scope decision 6): the look inside High. ?look=top|0..3 pins a step (look-dev, measurements)
    const pinned = typeof location !== 'undefined' ? /[?&]look=(top|\d)(?:&|$)/.exec(location.search) : null;
    const ladder = createLookLadder({ kind: profile.kind, memory: loadLook(), forced: pinned ? (pinned[1] === 'top' ? 99 : Number(pinned[1])) : null, save: saveLook, now: () => Date.now() });
    const look0 = tier === 'high' ? ladder.knobs : { grass: false };
    const q0 = { ...qualityOf(tier, profile.kind), ...look0 };
    const { scene, layers, sun, hemi, sky, fireflies } = createScene();
    if (profile.kind !== 'desktop') applyTier(renderer, sun, tier, profile.kind, look0);
    // the decorative world and the farm's outer fence share one static batch
    const sceneryMat = models.createMaterial();
    sceneryMat.shadowSide = THREE.BackSide;   // closed crowns and rocks: no self-shadow acne (visual-16)
    addShaderPatch(sceneryMat, 'hh-shadow2', cheapShadows, shadowKernelKey);   // and no noisy weave on their terminators
    addSway(sceneryMat, { stiffness: 1.4, push: 0.6 });
    addFoliageTint(sceneryMat, { autumn: 1 });
    const occMap = { value: null };          // the ground map, once the ground exists (below)
    addOcclusionFade(sceneryMat, occMap);
    // the near forest edge and the overgrown land for sale cast shadows; the far forest ring never does (it is
    // outside the shadow box almost always, and a shadow refresh drew it all: performance-03)
    const scenery = createBatch({ name: 'scenery', material: sceneryMat, instances: 2048, vertices: 1 << 18, castShadow: true, receiveShadow: true });
    const sceneryFar = createBatch({ name: 'sceneryFar', material: sceneryMat, instances: 2048, vertices: 1 << 17, castShadow: false, receiveShadow: true });
    // RD-13 (QA wave 2: a 27.7 ms shadow refresh on the L25 farm): the forest rows behind the wall (8-20 m out) and the
    // reeds draw in the near band but cast no shadow; only the wall, the overgrowth and the world places do
    const sceneryMid = createBatch({ name: 'sceneryMid', material: sceneryMat, instances: 2048, vertices: 1 << 17, castShadow: false, receiveShadow: true });
    layers.terrain.add(scenery.mesh, sceneryMid.mesh, sceneryFar.mesh);
    const ground = createGround(layers, { scenery, quality: q0.tufts });
    occMap.value = ground.uniforms.uGroundMap.value;
    const backdrop = buildBackdrop(scenery, { quality: q0.scenery, far: sceneryFar, mid: sceneryMid });
    const cam = createCamera(undefined, { touch: profile.kind !== 'desktop', kind: profile.kind, shown: () => Boolean(R?.state) && !covered });
    const badges = createBadges(layers.badges);
    const objects = createObjectsView(layers, { badges, now });
    const life = createAmbientLife(layers, { now, overlay });
    const avatars = createAvatarsView(layers, overlay, (x, z, y) => toScreenM(x * TILE_M, z * TILE_M, y));
    call(avatars, 'setNow', now);
    const animals = createAnimalsView(layers, overlay, toScreenM, { now, covered: (x, y) => underHud(x, y, R?.insets, R?.rect) });
    const fx = createFx(layers.fx, overlay, toScreenM, { renderer, size: () => ({ w: R?.cssW || 1, h: R?.cssH || 1 }) });
    fx.setColors((pid) => R?.state?.players?.[pid]?.color);
    const stage = createStage();
    objects.setHeld((id) => stage.held(id));
    // wave 4 (owner wish 10): the bird baths' water ripples and their visitors (one instanced draw for all of them)
    const baths = createBirdBaths({ layer: layers.fx, fx });
    // wave 5 (owner wish list 1 #3): frogs at the water and, after a rain, in the lawn's puddles (one instanced draw)
    const frogs = createFrogs({ layer: layers.animals, ground });
    objects.setFx(fx);
    ground.setFx(fx);
    // wave 4: roofs and canopies near the view drip in the rain (the picking proxies are their boxes)
    call(fx, 'setEaves', () => (R ? (R.proxyBoxes || (R.proxyBoxes = objects.proxies())) : null));
    life.setFx(fx);
    // Golden Hour's hearts gather round the farmers (render-life's avatar poses, tiles -> metres)
    call(life, 'setFarmers', () => {
      const out = [];
      for (const pid of Object.keys(R?.state?.players || {})) {
        const p = call(avatars, 'poseOf', pid);
        if (p && Number.isFinite(p.x)) out.push({ x: p.x * TILE_M, z: p.z * TILE_M });
      }
      return out;
    });
    call(animals, 'setFx', fx);
    call(avatars, 'setFx', fx);
    call(fx, 'setQuality', q0.particles);
    call(life, 'setQuality', q0.life);
    call(frogs, 'setQuality', q0.life);
    call(animals, 'setSkinnedMax', q0.skinned);
    ground.grass.setOn(q0.grass);
    call(avatars, 'setTargetLocator', (id) => {
      const p = objects.worldPosOf(id) || call(animals, 'positionOf', id);
      return p ? { x: p.x / TILE_M, z: p.z / TILE_M } : null;
    });
    call(fx, 'setLocator', (pid) => call(avatars, 'screenPosOf', pid) || null);
    const ghost = createGhost(layers.ui3d, { smooth: true });
    // The world places (wave 2): static parts in the scenery batches, moving parts (the barge, its crates, the mill
    // wheel) in one small dynamic batch that costs a draw call only while something of it is in view
    const dynMat = models.createMaterial({ side: THREE.DoubleSide });
    addShaderPatch(dynMat, 'hh-shadow2', cheapShadows, shadowKernelKey);      // G4: every receiver takes the cheap lookup
    addSway(dynMat, { stiffness: 1.2, push: 0.4 });
    const dyn = createBatch({ name: 'worldDyn', material: dynMat, instances: 32, vertices: 1 << 16, castShadow: false, receiveShadow: true });
    layers.objects.add(dyn.mesh);
    // wave 4b (owner wish 1): the balloon's loot crates fall, wait and open in the same dynamic batch (no draw of their own)
    const crates = createCrates({ dyn, fx });
    // release 1.0 D1 (life-feel): the surprise gift boxes on the porch, in the same dynamic batch (no draw of their own)
    const gifts = createGiftView({ dyn, fx });
    const wctx = { scenery, glows: objects.glows, fx };
    const river = createRiver(wctx);
    const land = createLandFeatures({ ...wctx, mid: sceneryMid });
    const world = [river, createBargeView({ dyn, fx, mooring: river.mooring }), createFair({ ...wctx, dyn }), createTown({ ...wctx, scenery: sceneryFar }),
      createRestoration({ ...wctx, dyn }), land, createGrandmaVisit({ layers, dyn, scenery, fx })];
    // version 2: the machines, the merchant's wagon, the village site and Winter Lights, in a row outside the fence
    const yard = createYard({ objects, badges, now, me: () => R?.me ?? null, changed: () => { if (R) R.cullDirty = true; dirty = true; } });
    world.push(yard);
    for (const b of [scenery, sceneryFar]) b.onChange(() => { if (R) { R.shadowDirty = true; R.cullDirty = true; } dirty = true; });
    sceneryMid.onChange(() => { if (R) R.cullDirty = true; dirty = true; });
    let proxyCache = null;
    // QA r4 S4-01: a model swapped in for a box asks for a frame, as the scenery and twins do
    objects.snow.onChange(() => { if (R) R.cullDirty = true; dirty = true; });          // v2: a roof's snow arrived or moved
    objects.onStaticChange(() => { proxyCache = null; dirty = true; if (R) { R.proxyBoxes = null; R.shadowDirty = true; R.cullDirty = true; } });
    // RD-13 (QA wave 2: a 27.7 ms static shadow refresh on the L25 farm): the shadow map is drawn in a pass of its own
    // (renderShadows below) from the buildings' far-band twins, which live only in this scene
    const shadowScene = new THREE.Scene();
    shadowScene.add(objects.batches.shadowTwins.mesh);
    objects.batches.shadowTwins.onSwap(() => { if (R) R.shadowDirty = true; dirty = true; });
    objects.batches.shadowTwins.onChange(() => { if (R) R.shadowDirty = true; });
    const pick = createPicker(cam.camera, {
      // a landed loot crate is a pick target too (only while one is on the farm: no allocation otherwise)
      proxies: () => { const p = proxyCache || (proxyCache = objects.proxies()); const c = crates.proxies(); const g = gifts.proxies(); return c.length || g.length ? p.concat(c, g) : p; },
      animals: () => call(animals, 'pickables') || [],
      solid: (id, from, way) => objects.solidAt(id, from, way),
      ground,
      places: () => world.flatMap((m) => m.places()),
    });
    const daynight = createDayNight({ scene, sun, hemi, sky, renderer, look: LOOK, grade: GRADE });
    const weather = createWeather();
    const lod = createLod();
    const gpuTimer = createGpuTimer(renderer);
    const auto = gpuTimer ? createAutoTier(tier, { kind: profile.kind }) : createIntervalTier(tier, { kind: profile.kind });
    const motionPref = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
    R = {
      renderer, scene, layers, sun, hemi, sky, fireflies, cam, ground, scenery, sceneryFar, objects, avatars, animals, fx, ghost, badges, pick, world, dyn, worldState, land, yard, baths, crates, gifts, frogs,
      stage, late: null, round: null, hurried: false,
      daynight, weather, lod, auto, ladder, pace: createPace(), gpuTimer, life, canvas, now, state: null, me: null, fps: 0, frames: 0, fpsAt: 0, lastFed: 0, calm: 1,
      lastCam: null, cullDirty: true, duets: new Map(), staticBatches: [scenery, sceneryMid, sceneryFar, objects.batches.trees, objects.batches.statics, objects.batches.smalls],
      level: 0, levelAt: 0, leveled: 0, levelActs: null, waveAt: 0,
      tier, tierMode: QUALITY[quality] ? 'fixed' : 'auto', motion: motionPref, dayMode: 'cycle', clockOverride: null,
      rect: canvas.getBoundingClientRect(), shadowDirty: true, shadowRenders: 0, shadowFit: null, camMoving: false,
      skyAt: 0, sky0: null, wx: null, blocker: null, partnerOn: new Map(), seasonAt: 0, seasonOverride: null, season: null, mode: 0, backdrop,
      lastPick: null, inputAt: 0, loop: null, eco: false,
      profile, gpu, q: q0, autoGpu: Boolean(gpuTimer), cssW: 0, cssH: 0, ptrType: 'mouse', touches: new Set(), clearAt: null, lost: 0, contextLost: false, glides: 0,
      arriving: false, shadowAt: -Infinity, first: null,
      shadowScene, shadowRT: new THREE.WebGLRenderTarget(1, 1), nullCam: (() => {
        // a camera that sees nothing (below the world, looking down): the shadow pass's own main pass culls everything
        const c = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2);
        c.position.set(0, -5000, 0); c.lookAt(0, -6000, 0); c.updateMatrixWorld();
        return c;
      })(),
    };
    /** Draw the static shadow map now, in its own pass: the sun and the casters (the scenery wall, the farm's trees,
     *  the buildings' shadow twins) visit the shadow scene, render into a 1 x 1 target with a camera that sees
     *  nothing (so only the shadow pass costs), then go home. */
    R.renderShadows = () => {
      const movers = [sun, sun.target, scenery.mesh, objects.batches.trees.mesh];
      const parents = movers.map((o) => o.parent);
      for (const o of movers) shadowScene.add(o);
      for (const b of R.staticBatches) b.mesh.perObjectFrustumCulled = true;
      objects.batches.shadowTwins.mesh.perObjectFrustumCulled = true;
      renderer.shadowMap.needsUpdate = true;
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(R.shadowRT);
      renderer.render(shadowScene, R.nullCam);
      renderer.setRenderTarget(prev);
      renderer.shadowMap.needsUpdate = false;
      movers.forEach((o, i) => { if (parents[i]) parents[i].add(o); else shadowScene.remove(o); });
    };
    // G11a: a plot that turns ripe ON SCREEN is a moment (life-feel adds the sparkle and the sound): tiles at the facade
    objects.onRipened(({ id, x, z, crop }) => {
      if (!ripenSubs.size || (R.waveAt && performance.now() - R.waveAt < 3000)) return;   // a new level's light says it for all
      const sp = toScreenM(x, z, 0.4);
      if (!sp.visible) return;
      const ev = { id, crop, pos: { x: x / TILE_M, z: z / TILE_M }, screen: { x: sp.x, y: sp.y } };
      for (const fn of ripenSubs) { try { fn(ev); } catch (err) { console.error('view ripened listener', err); } }
    });
    // ui-shell P-05 (M9, ux-first#9): a soft breathing ring on the tiles a guide step points at (view.pulse), apart from
    // the controller's brush (view.highlight); one instanced draw only while a tile pulses
    R.pulse = createRings(layers.gridFx, { color: '#FFF1B8', name: 'pulseRings', breath: 0.38, speed: 0.75 });
    // G14: ?stats=1 shows fps, tier and draw calls in a corner (the module loads only with the parameter)
    if (typeof location !== 'undefined' && /(?:^|[?&])stats=1(?:&|$)/.test(location.search)) {
      import('./stats-hud.js').then((m) => { R.statsHud = m.mountStatsHud({ stats: () => this.stats() }); }, () => {});
    }
    this.setMotion(motionPref);
    this._watchViewport(canvas);
    this._watchPointer(canvas);
    this._watchContext(canvas);
    // scenery and the first shadow pass once the backdrop models arrive
    scenery.onSwap(() => { R.shadowDirty = true; dirty = true; });
    // R3-01: a late manifest re-syncs what was drawn without it
    R.offManifest = models.onManifest(() => this._lateManifest());
    R.staticBatches.push(objects.snow.batch);          // v2: the roofs' snow keeps its culled list at rest too
    R.loop = startLoop({
      renderer,
      // at rest (qa2 CL-03): ambient that travels at most LOOP.restFps, slow ambient alone at LOOP.calmFps, and a frame
      // every 500 ms after LOOP.idleMs without input; the loop sleeps between far-apart frames
      // (version 2, S9: from what a frame costs, look-ladder.js createPace; LOOP's rates are the floor it returns to)
      ambientFps: () => Math.max(Math.min(LOOP.restFps, R.eco ? 20 : QUALITY[R.tier].ambientFps), R.tier === 'high' ? this._rates().ambient : 0),
      interactiveFps: () => (R.eco ? 30 : this._rates().interactive),
      calmFps: () => (R.tier === 'high' ? this._rates().calm : LOOP.calmFps),
      idleMs: LOOP.idleMs,
      napMs: LOOP.napMs,
      want: (dt, t, idleMs) => { R.tickAt = performance.now(); return this._tick(dt, t, idleMs); },
      onRaf: (ms) => R.ladder.raf(ms),
      isDirty: () => dirty,
      clearDirty: () => { dirty = false; },
      frame: (dt, t, mode) => {
        R.mode = mode;
        this._applyLook(mode);
        // a new size clears the canvas: only in the frame that draws it (QA r3: an empty blue farm for 1 to 4 frames)
        const pr = Math.min(window.devicePixelRatio || 1, R.q.pixelRatio);
        if (Math.abs(renderer.getPixelRatio() - pr) > 1e-3) renderer.setPixelRatio(pr);
        // mobile profiles never redraw the shadow map while the camera moves: it waits for the rest (RD-13's cost)
        const shadow = !R.inside && R.shadowDirty && sun.castShadow && (R.q.panShadows || !R.camMoving)
          && !(R.arriving && t - R.shadowAt < ARRIVE_SHADOW_MS);
        if (shadow) {
          R.shadowAt = t;
          R.shadowDirty = false;
          R.shadowRenders++;
          const ts = performance.now();
          R.renderShadows();
          R.shadowMs = performance.now() - ts;
          R.shadowTris = renderer.info.render.triangles;
        }
        // the static batches keep last frame's culled draw list while the camera rests (performance-17: three
        // re-culled ~1,100 instances and re-uploaded their indirect textures every render); any camera move, a
        // placement or move, and every shadow refresh (its own camera) culls again
        const cm = cam.camera.matrixWorld.elements; const pm = cam.camera.projectionMatrix.elements;
        let same = R.lastCam !== null && !R.cullDirty && !shadow;
        for (let i = 0; same && i < 16; i++) if (cm[i] !== R.lastCam[i] || pm[i] !== R.lastCam[16 + i]) same = false;
        if (!R.lastCam) R.lastCam = new Float64Array(32);
        for (let i = 0; i < 16; i++) { R.lastCam[i] = cm[i]; R.lastCam[16 + i] = pm[i]; }
        R.cullDirty = false;
        for (const b of R.staticBatches) b.mesh.perObjectFrustumCulled = !same;
        // the auto tier measures the GPU, never the frame interval (performance-09); shadow refreshes are rare
        // one-offs and do not count
        const timer = R.gpuTimer;                // re-created after a context restore
        const timed = (R.tierMode === 'auto' || R.tier === 'high') && timer && !shadow;
        if (timed) timer.begin();
        if (R.inside) renderer.render(R.interior.scene, R.interior.camera);
        else renderer.render(scene, cam.camera);
        if (timed) timer.end(t);
        R.frames++;
        if (!covered) R.pace.feed({ gpu: timed && !R.inside ? R.gpuMs : NaN, cpu: shadow ? NaN : performance.now() - (R.tickAt || performance.now()) });
        gate.frame();                            // G12: a frame drawn (counts once the first view's models are in)
        if (t - R.fpsAt >= 1000) { R.fps = Math.round((R.frames * 1000) / (t - R.fpsAt)); R.frames = 0; R.fpsAt = t; }
        // G1: the auto tier drops only on frames really missed: the interval between two interactive rendered frames
        if (mode === 2 && R.lastMode === 2 && R.lastFrameT) {
          call(R.auto, 'interval', t - R.lastFrameT);
          // version 2: the look ladder reads the same frames; one with a shadow redraw or a hidden window is no verdict
          if (R.tier === 'high' && !R.inside && !shadow && !R.lastShadow && !covered && !R.arriving && gate.ready !== false && !(typeof document.hasFocus === 'function' && !document.hasFocus())) {
            R.ladder.frame({ ms: t - R.lastFrameT, cpu: performance.now() - (R.tickAt || performance.now()), gpu: R.gpuMs });
            R.ladder.settled();
          }
        }
        R.lastMode = mode; R.lastFrameT = t; R.lastShadow = shadow;
        for (const fn of frameFns) fn(dt, now());
        if ((R.tierMode === 'auto' || R.tier === 'high') && !covered) this._feedAuto(t, mode);
        if (covered) R.loop.pause('covered');    // one frame at a time under the painting (_coverFrame)
      },
    });
    if (hidden) { covered = true; R.loop.pause('covered'); this._coverFrame(); }
    // Shader warm-up (performance-06): every lazily created material exists (hidden) and compiles now, in
    // parallel where the browser can (KHR_parallel_shader_compile), instead of stalling the first harvest.
    this._warmup();
  },

  /** A frame under the boot's painting, when the main thread has nothing better to do. */
  _coverFrame() {
    cancelIdle(coverT);
    coverT = covered ? idleSoon(() => { if (covered) R.loop.resume('covered'); }) : null;
  },

  /** The painting is about to go (or nothing covers the canvas after all): the frame loop runs, and the rest of the
   *  models arrive one per idle slice, each growing in. */
  uncover() {
    if (!R || !covered) return;
    covered = false;
    cancelIdle(coverT);
    dirty = true;
    R.loop.resume('covered');
    turnsLifted();
    R.arriving = true;
    const t0 = performance.now();
    const look = () => {
      const left = turnsWaiting() > 0 || assetsPending() > 0;
      const slowLink = linkWait() >= ARRIVE_MAX_MS && turnsWaiting() < 2;       // more in the queue: the processor is behind
      if (left && (performance.now() - t0 < ARRIVE_MAX_MS || !slowLink)) { setTimeout(look, 200); return; }
      this.showBoxes();
      if (left) { setTimeout(look, 1000); return; }
      R.arriving = false;
      paceTurns(false);
      this._machines();
      dirty = true;
    };
    setTimeout(look, 200);
  },

  /** Objects still without their model show their tan box now: the link is so slow that an empty spot would lie about
   *  the farm for long (ui/index.js decides at the lift; ARRIVE_MAX_MS otherwise). */
  showBoxes() { hidePlaceholders(false); dirty = true; },

  /**
   * v2 S5.5: the model keys of the first state. `must`: what the painting waits for: the farmhouse and the barn and the
   * fields in view, the farmers on screen, everything close to mine (the scenery too). `rest`: what else is in view,
   * nearest first; it arrives in the first second and grows in.
   */
  _firstModels() {
    const me = call(R.avatars, 'poseOf', R.me);
    const mx = me ? me.x * TILE_M : NaN; const mz = me ? me.z * TILE_M : NaN;
    const far = (x, z) => (me ? Math.hypot(x - mx, z - mz) : 0);
    const close = (x, z) => Boolean(me) && far(x, z) <= CLOSE_M;
    const seen = (x, z) => this._nearView(x, z);
    const farmers = Object.keys(R.state.players).flatMap((pid) => call(R.avatars, 'rigKeysOf', pid) || []);
    const home = R.objects.keysWhere((x, z, rec) => HOME_KEY.test(rec.key) && seen(x, z));
    const field = R.objects.keysWhere((x, z, rec) => rec.kind === 'plot' && seen(x, z));
    const near = [...R.objects.keysWhere(close), ...R.staticBatches.flatMap((b) => b.missingWhere(close))];
    const must = [...new Set([...home, ...(call(R.avatars, 'rigKeysOf', R.me) || []), ...farmers, ...field, ...near])].filter((k) => models.has(k));
    const at = new Map();
    const note = (k, d) => { if (!(at.get(k) <= d)) at.set(k, d); };
    R.objects.keysWhere((x, z, rec) => { if (seen(x, z)) for (const k of [rec.key, rec.cropKey]) if (k) note(k, far(x, z)); return false; });
    // what stands in the batches without a record of its own: the row outside the fence (the wagon!), the woods (QA R-2)
    for (const b of R.staticBatches) b.missingWhere((x, z, k) => { if (seen(x, z)) note(k, far(x, z)); return false; });
    const rest = [...at].filter(([k]) => models.has(k) && !must.includes(k)).sort((a, b) => a[1] - b[1]).map(([k]) => k);
    return { must, rest };
  },
  /** main.js, after the first state: the files of _firstModels().must in their order (net/packs.js fetches them first). */
  firstFiles() { return R && R.state ? filesOf(this._firstModels().must) : []; },

  async _warmup() {
    const { fx, ghost, renderer, scene, cam } = R;
    try {
      call(fx, 'warmup', true);
      const hold = call(ghost, 'warmup', true);
      const extra = [call(R.avatars, 'warmup'), call(R.animals, 'warmup'), call(R.life, 'warmup'), call(R.baths, 'warmup'), call(R.crates, 'warmup'), call(R.gifts, 'warmup'), call(R.frogs, 'warmup')].flat().filter(Boolean);
      await warmupCompile(renderer, scene, cam.camera);       // F6a: no warning without KHR_parallel_shader_compile
      for (const o of extra) if (o && o.removeFromParent) o.removeFromParent();
      void hold;
    } catch (err) {
      console.warn('shader warm-up failed (shaders compile on first use instead)', err);
    } finally {
      call(fx, 'warmup', false);
      call(ghost, 'warmup', false);
      dirty = true;
    }
  },

  /** Feed finished GPU timer results (or, without the extension, interactive frame intervals) to the auto tier. */
  _feedAuto(t, mode) {
    let changed = null;
    // version 2 (decision 6): the look inside High gives way first (pixels, shadows, grass); only then the tier
    const auto = R.tierMode === 'auto' && (R.tier !== 'high' || R.ladder.spent);
    if (R.gpuTimer) {
      for (const [ms, at] of R.gpuTimer.poll()) {
        const dt = R.lastFed ? (at - R.lastFed) / 1000 : 0;
        R.lastFed = at;
        R.gpuMs = ms;
        if (auto) changed = R.auto.feed(ms, dt) || changed;
      }
    } else if (auto && mode === 2 && !R.autoGpu) {
      const dt = R.lastFed ? (t - R.lastFed) / 1000 : 0;
      if (R.lastFed && dt < 0.1) changed = R.auto.feed(t - R.lastFed, dt);
      R.lastFed = t;
    }
    if (changed) { noteAutoTier(changed); this.setQuality(changed, { keepMode: true }); }
  },

  /** A gentle rainbow (wave 4, owner wish 12): after some showers, by day, an arc facing the camera (one transparent ring,
   *  drawn only while it shows). G10: each pixel fades out where the ground behind it (or within RAINBOW.marginM) is the
   *  farm's own land, so it never crosses a field. QA r1 R-04: the arc stands where the view shows land the farm does
   *  not own (rainbowArc), just in front of that ground (depth-tested: nearer trees and roofs stand before it); it is
   *  placed again when the camera comes to rest, with a cross-fade (a cut under reduced motion). */
  _rainbow(wx, dt = 1 / 60) {
    const day = R.sky0 ? 1 - R.sky0.night : 1;
    // 1.0: a crate's Rainbow Watering Can at work raises the same rainbow
    const can = R.state?.farm?.powerups?.rainbow?.until > R.now() ? 0.85 : 0;
    const k = Math.max(wx.rainbow || 0, can) * Math.max(0, day * 1.4 - 0.4) * (R.inside ? 0 : 1);
    R.rbWant = 0;
    if (!(k > 0.01)) { if (R.rainbow) R.rainbow.visible = false; R.rbArc = null; R.rbAlpha = 0; R.rbSwap = false; R.rbPose = null; return; }
    if (!R.rainbow) {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: RAINBOW.depthTest, fog: false,
        uniforms: { uK: { value: 0 }, uGroundMap: R.ground.uniforms.uGroundMap, uMargin: { value: RAINBOW.marginM } },
        vertexShader: 'varying vec3 vP; varying vec3 vW; void main() { vP = position; vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
        fragmentShader: `uniform float uK; uniform sampler2D uGroundMap; uniform float uMargin; varying vec3 vP; varying vec3 vW;
          vec3 bow( float t ) { return clamp( vec3( abs( t * 6.0 - 3.0 ) - 1.0, 2.0 - abs( t * 6.0 - 2.0 ), 2.0 - abs( t * 6.0 - 4.0 ) ), 0.0, 1.0 ); }
          float owned( vec2 g ) { vec2 uv = g / ${(128).toFixed(1)}; return ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) ? 0.0 : texture2D( uGroundMap, uv ).b; }
          void main() {
            float r = length( vP.xy ); float t = clamp( ( r - 0.88 ) / 0.12, 0.0, 1.0 );
            float a = atan( vP.y, vP.x ) / 3.14159265;
            float edge = smoothstep( 0.0, 0.2, t ) * smoothstep( 1.0, 0.8, t ) * smoothstep( 0.04, 0.3, a ) * smoothstep( 0.96, 0.7, a );
            // the ground behind this pixel (the camera ray to y = 0) and its surroundings: the farm's land fades the arc out
            vec3 d = normalize( vW - cameraPosition );
            float farm = 0.0;
            if ( d.y < -1e-3 ) {
              vec2 g = cameraPosition.xz + d.xz * ( -cameraPosition.y / d.y );
              farm = max( owned( g ), max( max( owned( g + vec2( uMargin, 0.0 ) ), owned( g - vec2( uMargin, 0.0 ) ) ), max( owned( g + vec2( 0.0, uMargin ) ), owned( g - vec2( 0.0, uMargin ) ) ) ) );
            }
            float keep = 1.0 - smoothstep( 0.02, 0.25, farm );
            if ( keep * edge < 0.002 ) discard;
            gl_FragColor = vec4( mix( bow( 1.0 - t ) * 0.95, vec3( 1.0 ), 0.2 ), uK * 0.24 * edge * keep );
          }`,
      });
      R.rainbow = new THREE.Mesh(new THREE.RingGeometry(0.88, 1, 72, 1, 0, Math.PI), mat);
      R.rainbow.frustumCulled = false;
      R.rainbow.renderOrder = 3;
      R.layers.fx.add(R.rainbow);
      R.rbAlpha = 0;
    }
    const cam = R.cam.camera;
    // placed again only at rest (a moving view keeps the arc where it stands in the world), at most twice a second
    const pose = `${cam.position.x.toFixed(2)},${cam.position.y.toFixed(2)},${cam.position.z.toFixed(2)},${cam.quaternion.y.toFixed(4)},${cam.aspect.toFixed(3)}`;
    const now = performance.now();
    if (!R.camMoving && (pose !== R.rbPose || now - (R.rbAt || 0) > 2000) && now - (R.rbAt || 0) > 500) {
      const moved = pose !== R.rbPose;
      R.rbPose = pose; R.rbAt = now;
      const next = this._rainbowPlace();
      // a view that moved always gets its own place; an unmoved one only when the land changed under the arc
      if ((next || R.rbArc) && (moved || !samePlace(R.rbArc, next))) { R.rbNext = next; R.rbSwap = true; }
    }
    if (R.rbSwap) {
      // a new place: fade the old arc out, then the new one in (a cut under reduced motion)
      R.rbAlpha = R.motion === 'full' && R.rbArc ? Math.max(0, R.rbAlpha - dt * 3) : 0;
      if (R.rbAlpha <= 0) { R.rbArc = R.rbNext; R.rbSwap = false; }
    } else if (R.rbArc) R.rbAlpha = R.motion === 'full' ? Math.min(1, R.rbAlpha + dt * 1.5) : 1;
    if (!R.rbArc) { R.rainbow.visible = false; R.rbWant = R.rbSwap ? WANT.AMBIENT : 0; return; }
    const A = R.rbArc;
    R.rainbow.position.copy(A.pos);
    R.rainbow.quaternion.copy(cam.quaternion);
    R.rainbow.scale.setScalar(A.scale);
    R.rainbow.material.uniforms.uK.value = k * R.rbAlpha;
    R.rainbow.visible = R.rbAlpha > 0.005;
    if (R.rbSwap || R.rbAlpha < 1) R.rbWant = WANT.AMBIENT;
  },

  /** QA r1 R-04: the rainbow's place for this view: a coarse grid of camera rays to the ground (y = 0) marks where the
   *  view shows land the farm does not own (the shader's margin included) and how deep that ground lies; rainbowArc
   *  picks the arc; it stands at 0.85 of the nearest free ground under its band (so it is never behind the woods it
   *  stands over). Returns { pos, scale, cx, cy, r } in world metres, or null when the view shows no free land. */
  _rainbowPlace() {
    const cam = R.cam.camera; const aspect = cam.aspect || 16 / 9;
    const cols = Math.max(8, Math.round(14 * aspect)); const rows = 14;
    const o = cam.position; const d = R.rbD || (R.rbD = new THREE.Vector3());
    const fwd = R.rbF || (R.rbF = new THREE.Vector3()); fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
    const M = RAINBOW.marginM; const own = (x, z) => R.ground.ownedAt(Math.floor(x / TILE_M), Math.floor(z / TILE_M));
    const free = new Uint8Array(cols * rows); const depth = new Float32Array(cols * rows);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const n = j * cols + i;
        d.set(((i + 0.5) / cols) * 2 - 1, ((j + 0.5) / rows) * 2 - 1, 0.5).unproject(cam).sub(o);
        if (d.y >= -1e-4) { free[n] = 1; depth[n] = 1e6; continue; }      // above the horizon (this camera never sees it)
        const t = -o.y / d.y; const x = o.x + d.x * t; const z = o.z + d.z * t;
        free[n] = own(x, z) || own(x + M, z) || own(x - M, z) || own(x, z + M) || own(x, z - M) ? 0 : 1;
        depth[n] = t * d.dot(fwd);
      }
    }
    const cell = (x, y) => Math.min(rows - 1, Math.max(0, Math.floor(((y + 1) / 2) * rows))) * cols + Math.min(cols - 1, Math.max(0, Math.floor(((x / aspect + 1) / 2) * cols)));
    const arc = rainbowArc((x, y) => free[cell(x, y)] === 1, aspect);
    if (!arc) return null;
    let near = Infinity;
    for (let k = 0; k < 24; k++) {
      const a = Math.PI * (0.12 + 0.76 * (k + 0.5) / 24);
      const x = arc.cx + Math.cos(a) * arc.r * 0.94; const y = arc.cy + Math.sin(a) * arc.r * 0.94;
      if (Math.abs(x) > aspect || Math.abs(y) > 1) continue;
      const n = cell(x, y);
      if (free[n]) near = Math.min(near, depth[n]);
    }
    const D = Math.min(Math.max(near * 0.85, R.cam.get().dist * 0.5), R.cam.get().dist * 4);
    const halfH = D * Math.tan((cam.fov / 2) * Math.PI / 180);
    const right = (R.rbR || (R.rbR = new THREE.Vector3())).set(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = (R.rbU || (R.rbU = new THREE.Vector3())).set(0, 1, 0).applyQuaternion(cam.quaternion);
    const pos = new THREE.Vector3().copy(o).addScaledVector(fwd, D).addScaledVector(right, arc.cx * halfH).addScaledVector(up, arc.cy * halfH);
    return { pos, scale: arc.r * halfH, ...arc };
  },

  /** The bird baths' per-tick options (one reused object: no garbage per tick). */
  _bathOpts(c, wx) {
    const o = R.bathOpts || (R.bathOpts = { night: 0, rain: 0, motion: 'full', focus: { x: 0, z: 0 } });
    o.night = R.sky0 ? R.sky0.night : 0; o.rain = wx.rain; o.motion = R.motion; o.focus.x = c.tx; o.focus.z = c.tz;
    return o;
  },

  /** The frogs' per-tick options (wave 5; one reused object): dusk-ness (dusk into night), the wet lawn, the season. */
  _frogOpts(c, wx) {
    const o = R.frogOpts || (R.frogOpts = { dusk: 0, wet: 0, season: 'summer', motion: 'full', focus: { x: 0, z: 0, dist: 55 } });
    const s = R.sky0;
    o.dusk = s ? Math.max(s.night || 0, s.phase === 'dusk' ? s.k : 0) : 0;
    o.wet = R.season === 'winter' ? 0 : Math.max(wx.rain || 0, wx.puddle || 0);
    o.season = R.season || 'summer'; o.motion = R.motion;
    o.focus.x = c.tx; o.focus.z = c.tz; o.focus.dist = c.dist;
    return o;
  },

  /** The crates' per-tick options (one reused object). */
  _crateOpts() {
    const o = R.crateOpts || (R.crateOpts = { motion: 'full' });
    o.motion = R.motion;
    return o;
  },

  /** One loop step before a possible render: advance everything, return the frame mode wanted (0|1|2). */
  _tick(dt, t, idleMs = 0) {
    if (R.sizeDue) R.resize();
    if (R.state) this._stageStep();
    const now = R.clockOverride ?? R.now();
    const motionK = R.motion === 'full' ? 1 : R.motion === 'reduced' ? 0.45 : 0;
    // T3-7: before the loop falls to two frames a second, rain and snow thin out and the world's clock (sway, bubbles, ripe
    // crops, water) eases to a stop; the first touch starts both again
    R.fall = fallShown(R.fall ?? 1, idleMs, dt);
    WORLD.uTime.value = R.worldT = (R.worldT ?? t / 1000) + dt * R.fall;
    updateTweens(t / 1000);                     // render-life's shared tween clock (pops, springs, flights)
    // weather + sky (sky colours four times a second; they change over minutes)
    // the weather is a function of the farm seed: nothing to show (sunny, dry) until the state arrived
    const wx = R.state ? R.weather.update(now, dt, { farmSeed: R.state.meta.farmSeed }) : { kind: 'sunny', rain: 0, wet: 0, cloud: 0.15, wind: 1 };
    R.wx = wx;
    // the season first: the sky, the wet ground and the weather's look below read it (version 2)
    if (t - R.seasonAt > 60000 || !R.seasonAt) {
      R.seasonAt = t;
      const tz = R.state?.meta?.tz || 'Europe/Sofia';
      let season = R.seasonOverride;
      if (!season) { try { season = seasonOf(now, tz); } catch { season = 'summer'; } }
      WORLD.uSeason.value = SEASON_INDEX[season] ?? 1;
      if (season !== R.season) R.sky0 = null;             // the light follows the season at once
      R.season = season;
    }
    const winter = R.season === 'winter';
    WORLD.uWet.value = winter ? 0 : wx.wet;                // snow does not darken the ground (it was grey under snowfall)
    R.objects.setRaining(wx.kind === 'rain');
    // the calm, tidy board (GDD visual-ux §3.8, RD-40): once nothing is ripe, hungry or dry, the farm breathes
    // slower (0.6x sway) and the glints and bubbles are gone
    const need = R.objects.needs();
    const calm = need.ready + need.water + (call(R.animals, 'needs') || 0) === 0 && R.state ? 0.6 : 1;
    R.calm += (calm - R.calm) * Math.min(1, dt * 1.5);
    WORLD.uWind.value = BASE_WIND * wx.wind * motionK * R.calm;
    // sky colours change over minutes: 4 updates a second, or one every 5 s when the player asked for Still
    if (t - R.skyAt > (R.motion === 'still' ? 5000 : 250) || !R.sky0) {
      R.skyAt = t;
      // Golden Hour is a real farm event (farm.coop.golden), on the server clock even while look-dev shows
      // another sky moment
      const gold = goldenWindow(R.state, R.now());
      WORLD.uGold.value = gold;
      const localHour = new Date(now).getHours() + new Date(now).getMinutes() / 60;
      // every farm's first evening opens in morning light: the cycle runs from the farm's birth (RD-04)
      const skyNow = R.clockOverride ?? skyClock(now, R.state?.meta?.createdAt);
      const { sunMoved } = R.daynight.update(skyNow, { mode: R.dayMode, localHour, gold, weather: { rain: wx.rain, cloud: wx.cloud }, winter: winter ? 1 : 0 });
      const s = R.daynight.current;
      R.sky0 = s;
      // without a shadow map (a phone below High, the desktop Low tier): soft blob shadows painted beside tall
      // objects, on every profile (G1, graphics#2: desktop Low floated)
      R.ground.setBlobShadows(blobShadowDir(R.sun.castShadow, s.sunDir));
      WORLD.uNight.value = s.night;
      R.fireflies.visible = s.night > 0.02 && R.motion !== 'still' && !winter;
      R.ground.setHaze(s.fog);
      call(R.ground, 'setSun', s.sunDir);
      // version 2 (R11): fair-weather clouds drift over the farm where you can see them; under a closed sky they blur out
      R.ground.setCloud((0.72 - wx.cloud * 0.17) * (1 - 0.6 * wx.rain) * (1 - 0.45 * s.night));
      call(R.life, 'setSky', s, wx, gold);
      // night water is deep blue under the moon, never the brightest thing on screen (visual-after D3); the sun's strength
      // relative to noon's (3.14 since G2: noon water keeps HEAD's brightness)
      const wn = 1 - 0.5 * s.night;
      const si = Math.min(1.15, s.sunI / 3.14);
      R.ground.water.setLight([(0.55 + 0.45 * si) * wn * 0.9, (0.58 + 0.42 * si) * wn * 0.95, (0.7 + 0.3 * si) * wn]);
      // G7 (graphics#8): glints in the sun's (moon's) colour, the horizon at grazing angles, warm at golden hour
      const el = Math.asin(Math.max(-1, Math.min(1, s.sunDir[1]))) * 180 / Math.PI;
      // R3-02: soft edges under a low sun (uniforms: no shadow redraw; from the tier's base, applyTier resets it)
      const soft = shadowSoftness(el, SHADOW_KERNEL.taps);
      R.sun.shadow.radius = shadowRadiusFor(R.q.shadowRadius * shadowSpread(winter, s.night), el);
      // a phone's boot look keeps its four taps (ground.js SHADOW_SOFT: the second grid is for the look the phone has proved)
      if (R.profile.kind !== 'desktop' && R.q.shadowRadius < 3) R.sun.shadow.radius = Math.min(R.sun.shadow.radius, SHADOW_KERNEL.wideAbove);
      R.sun.shadow.intensity = shadowIntensity(soft.intensity, winter ? 1 : 0, s.night, s.sunDir[1]) * (winter ? 1 - 0.38 * wx.rain : 1);   // snowfall softens it
      const warm = (1 - s.night) * Math.min(1, Math.max(0, (32 - el) / 12));
      const gk = Math.min(1.2, s.sunI / 3.14) * (1 - 0.75 * s.night);
      R.ground.water.setSun(s.sunDir, [s.sunColor[0] * gk, s.sunColor[1] * gk, s.sunColor[2] * gk], s.horizon, warm, R.tier !== 'low');
      R.sky.uniforms.uCloud.value = 0.3 + wx.cloud * 0.7;
      // rings round the jetty's piles and the barge's hull (RD-10)
      R.ground.water.setRipples(R.world.flatMap((m) => (typeof m.ripples === 'function' ? m.ripples() : [])));
      call(R.animals, 'setNight', s.night);
      call(R.avatars, 'setNight', s.night, s);            // wave 4: pets sleep from late dusk to dawn
      if (sunMoved) { this._fitShadow(true); }
      dirty = true;
    }
    // In winter the rain falls as snow (GDD §5.10; cosmetic: the rules still water)
    const snowing = winter;
    // wave 4 (owner wish 12): a drizzle or a downpour (wx.strength), a near layer of drops between the camera and the
    // farm, the wind's slant; puddles that fill and dry, rings on them; a rainbow after some showers (by day)
    const cp = R.cam.camera.position;
    const ct = R.lastCamGet || R.cam.get();
    R.rainNear = (R.rainNear || new THREE.Vector3()).set(cp.x + (ct.tx - cp.x) * 0.35, cp.y * 0.65, cp.z + (ct.tz - cp.z) * 0.35);
    const wd = WORLD.uWindDir.value; const sl = 0.1 + 0.16 * Math.max(0, wx.wind - 1);
    const ro = R.rainOpts || (R.rainOpts = { strength: 1, near: R.rainNear, wind: { x: 0, z: 0 } });     // reused: no garbage per tick
    ro.show = R.fall; ro.strength = wx.strength ?? 1; ro.wind.x = wd.x * sl; ro.wind.z = wd.y * sl;
    call(R.fx, 'rain', snowing ? 0 : wx.rain * (R.motion === 'still' ? 0 : 1), ro);
    ro.cssH = R.cssH || 768;
    if (snowing || R.snowing) { R.snowing = snowing && wx.rain > 0.005; call(R.fx, 'snow', R.snowing ? wx.rain : 0, ro); }
    call(R.ground, 'setRain', snowing ? 0 : wx.puddle ?? 0, snowing || R.motion === 'still' ? 0 : wx.rain * R.fall);
    this._rainbow(wx, dt);
    call(R.animals, 'setWeather', snowing ? 1 : wx.rain);       // bees stay in their hives in rain and snow
    for (const [id, until] of R.duets) if (R.now() > until) { R.duets.delete(id); R.objects.marker(id, 'duet', false); }
    const cursorMoving = cursors.update(dt);
    const camWant = R.cam.update(dt);
    const c = R.cam.get();
    R.lastCamGet = c;                          // the rain's near layer reads last tick's target (no second get())
    // shadow frustum: refit when a camera move ends (tech §10.9), or early when the view wandered far
    if (camWant === 2) {
      R.camMoving = true;
      OCCLUSION.moving.value = 1;
      if (R.q.panShadows && R.shadowFit && Math.hypot(c.tx - R.shadowFit.x, c.tz - R.shadowFit.z) > R.shadowFit.half * 0.45) this._fitShadow();
    } else if (R.camMoving) { R.camMoving = false; OCCLUSION.moving.value = 0; this._fitShadow(); }
    // wave 4 (owner wish 11): the lamps nearest the view light their surroundings at night (models.js LAMPS)
    this._lamps(c);
    // G8: the night halos, screen-stable (their size follows the camera's focal length); nothing drawn by day
    if (R.objects.halos) R.objects.halos.update(R.cam.camera, R.cssH || 768);
    if (R.ground.grass.update(R.cam.camera, c.dist)) dirty = true;           // version 2: the short grass in view
    const band = R.lod.update(lodDistance(c.dist, { kind: R.profile.kind, lodK: R.q.lodK, cssH: R.cssH }));
    if (band) { R.objects.setBand(band); R.ground.setBand(band); }
    // per instance: buildings and crops beyond the far band's distance of the eye draw their twins (wave 3, §8.6)
    if (call(R.objects, 'setEye', R.cam.camera.position, lodDistance(1, { kind: R.profile.kind, lodK: R.q.lodK, cssH: R.cssH }), c)) dirty = true;
    call(R.animals, 'setFocus', c.tx, c.tz, c.dist);
    call(R.fx, 'setFocus', c.tx, c.tz);
    const w = Math.max(
      motionK > 0 ? 1 : 0,
      call(R.life, 'update', dt, { motion: R.motion, season: R.season, focus: { x: c.tx, z: c.tz }, camera: R.cam.camera }) || 0,
      camWant,
      performance.now() - R.inputAt < 100 ? 2 : 0,
      cursorMoving ? WANT.MOVING : 0,
      R.ground.update(dt),
      R.objects.update(dt, t),
      R.badges.update(dt),
      call(R.animals, 'update', dt) || 0,
      call(R.avatars, 'update', dt) || 0,
      ...R.world.map((m) => m.update(dt, now, { motion: R.motion }) || 0),
      call(R.fx, 'update', dt) || 0,
      R.inside ? 0 : call(R.baths, 'update', dt, now, this._bathOpts(c, wx)) || 0,
      R.inside ? 0 : call(R.frogs, 'update', dt, now, this._frogOpts(c, wx)) || 0,
      R.inside ? 0 : R.crates.update(dt, R.now(), this._crateOpts()),
      R.inside ? 0 : R.gifts.update(dt, R.now(), this._crateOpts()),
      R.inside ? R.interior.update(dt, now, R.sky0, { motion: R.motion }) : 0,
      R.ghost.tick(dt) ? 2 : 0,
      isAnimating() ? 2 : 0,
      R.machines ? R.machines.update(dt, performance.now()) : 0,
      R.pulseOn ? WANT.AMBIENT : 0,                // a guide pulse breathes at the calm rate
      R.stage.running ? 2 : 0,                     // v2: something of the show is still to come
      R.rbWant || 0,                               // QA r1 R-04: the rainbow's cross-fade
    );
    // Farm Beauty ambience: the score and the complete decor sets (after objects.update re-checked the sets; at most
    // once a second, and only after a change)
    if (R.beautyDirty && R.state && t - (R.beautyAt || 0) > 1000) {
      R.beautyDirty = false;
      R.beautyAt = t;
      R.beauty = worldState.beautyOf(R.state);
      call(R.life, 'setBeauty', R.beauty, R.objects.completeSets());
      call(R.ground, 'setBeauty', R.beauty.stars);
    }
    return w;
  },

  /** Night lights (wave 4): window and lamp glass glow with the dusk, and up to LAMP_N real lights follow the lamps
   *  nearest the camera target (view-space positions every tick: the camera moves them; a farm has a few dozen lamps).
   *  The low tier (and a phone below its high tier) keeps the glow and the ground pools but no lights (one uniform branch
   *  skips them by day). */
  _lamps(c) {
    const s0 = R.sky0;
    const night = s0 ? s0.night : 0;
    LOOK.uGlow.value = s0 ? Math.max(night, s0.windows || 0) : 0;
    // phones light lamps only on their high tier (the glow and the ground pools stay on every tier)
    const on = night > 0.02 && !R.inside && !R.eco && (R.profile.kind === 'phone' ? R.tier === 'high' : R.tier !== 'low');
    LOOK.uLampK.value = on ? night : 0;
    const L = R.lamps || (R.lamps = { n: 0, best: Array.from({ length: LAMP_N }, () => ({ d: Infinity, l: null })), v: new THREE.Vector3() });
    L.n = 0;
    if (!on) return;
    const src = R.objects.lampSources ? R.objects.lampSources() : [];
    for (const b of L.best) { b.d = Infinity; b.l = null; }
    for (const l of src) {
      const d = Math.max(0, Math.hypot(l.x - c.tx, l.z - c.tz) - (l.r || 0));    // (a house lights far: counted from its edge)
      if (d > 45) continue;
      let i = LAMP_N - 1;
      if (d >= L.best[i].d) continue;
      while (i > 0 && L.best[i - 1].d > d) { L.best[i].d = L.best[i - 1].d; L.best[i].l = L.best[i - 1].l; i--; }
      L.best[i].d = d; L.best[i].l = l;
    }
    const inv = R.cam.camera.matrixWorldInverse;
    const U = LOOK.uLampPos.value;
    for (let i = 0; i < LAMP_N; i++) {
      const b = L.best[i];
      if (!b.l) { U[i].set(0, -1e4, 0, 0); continue; }
      L.v.set(b.l.x, b.l.y, b.l.z).applyMatrix4(inv);
      // far lamps fade out rather than pop as the nearest four change
      U[i].set(L.v.x, L.v.y, L.v.z, Math.min(1, Math.max(0, (45 - b.d) / 15)) * (b.l.k || 1));
      LOOK.uLampR.value[i].set(b.l.r || LAMP_R, b.l.clear || 0);
      L.n++;
    }
  },

  /**
   * The camera's pan bounds (tiles): the farm's land, plus the world places the couple uses once their system is
   * live (the Fair grounds, the jetty and the barge, the restoration sites), so a click on the barge or the tent is
   * always within reach and the village shows across the river from the bank (GDD §8.3). Never past the river.
   */
  _camBounds() {
    const b = { ...R.ground.bounds() };
    for (const m of R.world) {
      for (const p of m.places()) {
        if (!p.live || !p.box || p.place === 'town') continue;
        b.x0 = Math.min(b.x0, Math.floor(p.box.min.x / TILE_M));
        b.z0 = Math.min(b.z0, Math.floor(p.box.min.z / TILE_M));
        b.x1 = Math.max(b.x1, Math.ceil(p.box.max.x / TILE_M));
        b.z1 = Math.max(b.z1, Math.min(70, Math.ceil(p.box.max.z / TILE_M)));
      }
    }
    return b;
  },

  /** Fit the sun's shadow camera around what the camera sees (static cache: one re-render). RD-13: the box hugs the
   *  visible ground (it reaches further beyond the target than toward the camera), not a generous square round the
   *  target: 30 % less area to draw casters into, and sharper shadows. */
  /** Version 2 (S9): the frame rates in force. */
  _rates() {
    const proved = R.ladder.step > 0 && R.ladder.step === R.ladder.top;
    return R.pace.rates({ sinceInput: performance.now() - (R.inputAt || 0), display: R.ladder.display, proved, eco: R.eco });
  },
  /** Version 2: the knobs of the look step in force (High only; below it no grass, the tier's own numbers). */
  _lookKnobs() { return R.tier === 'high' ? R.ladder.knobs : { grass: false }; },
  /** Version 2: a look step that is due, applied inside the frame that shows it: at rest, together with the resting
   *  shadow redraw, so nothing is seen to change. No program recompiles and no tufts rebuild (setQuality's work). */
  _applyLook(mode) {
    if (R.tier !== 'high' || R.inside) return;
    const rest = !R.camMoving && !(R.touches && R.touches.size) && !(mode === 2 && performance.now() - R.inputAt < 180);
    const next = R.ladder.take({ rest });
    if (next === null) return;
    R.q = { ...qualityOf(R.tier, R.profile.kind), ...this._lookKnobs() };
    const sh = R.sun.shadow;
    if (R.q.shadowMap > 0 && sh.mapSize.x !== R.q.shadowMap) {
      sh.mapSize.set(R.q.shadowMap, R.q.shadowMap);
      if (sh.map) { sh.map.dispose(); sh.map = null; }
      R.shadowDirty = true;
    }
    sh.radius = R.q.shadowRadius;
    R.ground.grass.setOn(R.q.grass);
    if (R.q.grass) { R.ground.update(0); R.ground.grass.update(R.cam.camera, R.cam.get().dist); }
    R.skyAt = 0;                                 // the shadow's softness follows its map on the next tick
    R.lookChanges = (R.lookChanges || 0) + 1;
    dirty = true;
  },
  _fitShadow(force = false) {
    const { sun } = R;
    const c = R.cam.get();
    const s = R.sky0 ? R.sky0.sunDir : [-0.57, 0.8, 0.23];
    const fit = R.shadowFit;
    // the view's ground footprint lies ~0.12 dist beyond the target: centre the box there
    const p = R.cam.camera.position;
    const vx = c.tx - p.x; const vz = c.tz - p.z; const vl = Math.hypot(vx, vz) || 1;
    const ox = c.tx + (vx / vl) * 0.12 * c.dist; const oz = c.tz + (vz / vl) * 0.12 * c.dist;
    // G4: a phone's map covers exactly its own view (the farthest ground corner from the box centre)
    const half = R.profile.kind === 'desktop' ? shadowHalf(c.dist) : shadowHalfFor(c.dist, { kind: R.profile.kind, reach: this._groundReach(ox, oz) });
    if (!force && fit && Math.hypot(ox - fit.x, oz - fit.z) < 0.5 && Math.abs(half - fit.half) < 0.5) return;
    // snap the centre to whole metres so repeated refits of a resting view render the identical map
    const cx = Math.round(ox);
    const cz = Math.round(oz);
    sun.target.position.set(cx, 0, cz);
    sun.position.set(cx + s[0] * 160, s[1] * 160, cz + s[2] * 160);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 400 });
    sun.shadow.camera.updateProjectionMatrix();
    R.shadowFit = { x: cx, z: cz, half };
    R.shadowDirty = true;
    dirty = true;
  },

  /** The farthest point of the view's ground footprint from (cx, cz), metres (the four screen corners on y = 0; a
   *  corner above the horizon counts as far). */
  _groundReach(cx, cz) {
    const cam = R.cam.camera;
    const o = cam.position;
    const d = R.reachV || (R.reachV = new THREE.Vector3());
    let far = 0;
    for (const [nx, ny] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      d.set(nx, ny, 0.5).unproject(cam).sub(o);
      if (d.y > -1e-3) return Infinity;
      const t = -o.y / d.y;
      far = Math.max(far, Math.hypot(o.x + d.x * t - cx, o.z + d.z * t - cz));
    }
    return far;
  },

  setState(state, { me } = {}) {
    const first = !R.state;
    R.state = state;
    R.level = levelFromXp(state.farm.xp);
    if (me) R.me = me;
    R.ground.setKeepOut(yardLayout(state).keepOut);
    R.ground.setState(state);
    R.objects.setMe(R.me);
    R.objects.setState(state);
    call(R.animals, 'setState', state);
    R.avatars.setPlayers(state.players, me, (pid) => spawnAt(state, pid));
    call(R.avatars, 'setSeats', state.farm.coop?.bench || {}, state);
    call(R.life, 'setState', state);
    call(R.baths, 'setState', state);
    call(R.frogs, 'setState', state);
    R.crates.setState(state, R.now());
    R.gifts.setState(state, R.now());
    call(R.fx, 'setMe', R.me);
    const wnow = R.clockOverride ?? R.now();
    for (const m of R.world) m.setState(state, wnow);
    R.ground.setFeatures(R.land.owners());
    if (R.interior) R.interior.setState(state, { me: R.me, now: wnow });
    R.cam.setBounds(this._camBounds());
    if (first) { R.framed = Boolean(R.insets); this._openView(); }
    R.beautyDirty = true;
    R.seasonAt = 0;
    R.skyAt = 0;
    this._fitShadow(true);
    // G12: the first state's in-view models gate the reveal (a generous view: the boot may still ease the camera a little);
    // R3-01: a lost manifest is waited for (after the late re-sync; the curtain's timeout caps it)
    if (first) {
      // under the painting no frame has run yet: one step without a picture gives the camera its pose and lets every
      // view ask for its models now, together (what is in view is judged next; net/packs.js decides pack or single files
      // from what a family asks for in one go)
      if (covered) this._tick(1 / 60, performance.now());
      cancelIdle(coverT);
      const near = (x, z) => this._nearView(x, z);
      const inView = models.whenLoaded().then(() => {
        if (!covered) return models.ready(R.objects.keysWhere(near));
        const { must, rest } = this._firstModels();
        R.first = must;
        firstTurns(filesOf(must), filesOf(rest));
        return models.ready(must);
      }).then(() => R.objects.snow.ready(near, { drive: covered }));      // v2: in winter with the snow on their roofs
      gate.models(inView);
      inView.then(() => this.uncover(), () => this.uncover());
      // a slow link: the models are seconds away, so the shaders and textures come in meanwhile
      if (covered) coverT = { timer: setTimeout(() => this._coverFrame(), COVER_FRAME_MS) };
    }
    dirty = true;
  },

  /** R10 (v2): a phone's first view of a farm opens on its farmhouse and the near corner of the field (camera.js). */
  _openView() {
    const objs = R.state ? Object.values(R.state.farm.objects) : [];
    const h = objs.find((o) => o.def === 'farmhouse' && Number.isFinite(o.x));
    const def = h && defOf(h.def);
    const [w, d] = def ? footprint(def, h.rot ?? 0) : [0, 0];
    const plots = objs.filter((o) => o.def === 'plot' && Number.isFinite(o.x) && o.gh === undefined);
    const p = openingView(h ? { x: h.x + w / 2, z: h.z + d / 2 } : null, plots);
    if (!p) return;
    const off = this._insetShift();
    if (!R.cam.openAt(p.x + off.x, p.z + off.z)) return;
    dirty = true;
    const r = R.rect;
    if (!R.insets || !r || !(r.width > 0) || !(r.height > 0)) return;
    const screen = { w: r.width, h: r.height, ins: R.insets };
    // v2: a small farm's first view shows its whole field between the bars (Grandma's card is one)
    const field = wholeField(plots);
    if (field) { R.cam.openOn(field.map((c) => ({ x: c.x * TILE_M, z: c.z * TILE_M })), screen); return; }
    if (!h) return;
    // a grown one its farmhouse and the nearest of the row outside its fence (QA 0-5; the lantern is only a thin post)
    const corners = ({ min, max }) => [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => ({ x, y, z }))));
    const [hx, hz] = [(h.x + w / 2) * TILE_M, (h.z + d / 2) * TILE_M];
    const house = corners({ min: { x: hx - HOUSE.half, y: 0, z: hz - HOUSE.half }, max: { x: hx + HOUSE.half, y: HOUSE.top, z: hz + HOUSE.half } });
    const fits = (c) => fitMove(R.cam.boxOf(c, screen), screen, OPEN_YARD).zoom;
    const row = R.yard.places().filter((q) => q.yard !== 'lantern').map((q) => corners(q.box))
      .map((c) => [fits([...house, ...c]), c]).filter(([k]) => k < OPEN_YARD.far * 1.2)
      .sort((a, b) => a[0] - b[0]).slice(0, OPEN_YARD.n).map(([, c]) => c);
    // and the farmer by the porch, its feet at most behind the lower bar, when one of the row still fits with it (L1-19)
    const at = R.me && spawnAt(R.state, R.me);
    const me = at ? corners({ min: { x: at.x * TILE_M - 0.6, y: 0, z: at.z * TILE_M - 0.6 }, max: { x: at.x * TILE_M + 0.6, y: 2.6, z: at.z * TILE_M + 0.6 } }) : [];
    const views = [[...house, ...row.flat(), ...me], ...(row.length > 1 ? [[...house, ...row[0], ...me]] : [])];
    const all = views.find((c) => fits(c) < OPEN_YARD.far) ?? (row.length ? [...house, ...row.flat()] : []);
    if (all.length) R.cam.openOn(all, screen, OPEN_YARD, OPEN_YARD.far);
  },

  /** Inside the current view, with a margin (metres in, NDC test |x|, |y| <= 1.3). */
  _nearView(x, z) {
    v3.set(x, 0, z).project(R.cam.camera);
    return v3.z < 1 && Math.abs(v3.x) <= 1.3 && Math.abs(v3.y) <= 1.3;
  },

  /** G12 (release 1.0, feel#4): resolves once the models of the first view have loaded and been drawn, or after
   *  timeoutMs: { reason: 'ready' | 'timeout', ms } (ms since the render module loaded). ui-shell holds its painted
   *  curtain on it. */
  ready({ timeoutMs = 6000 } = {}) { return gate.wait({ timeoutMs }); },

  /** Release 1.0 (additive): view events. 'ripened' -> fn({ id, crop, pos: { x, z } tiles, screen: { x, y } CSS px }) when
   *  a plot turns ripe on screen (G11a: life-feel's sparkle and `find` sound). Returns an unsubscribe function. */
  on(event, fn) {
    if (event !== 'ripened' || typeof fn !== 'function') return () => {};
    ripenSubs.add(fn);
    return () => ripenSubs.delete(fn);
  },

  /** The store changed: noted now, read once with the next frame (v2, stage.js). A new farm ('*') is read at once. */
  sync(ids, topics) {
    if (!R || !R.state) return;
    dirty = true;
    R.stage.note(ids, topics);
    if (topics.has('xp') || topics.has('*')) {
      const lvl = levelFromXp(R.state.farm.xp);
      if (!topics.has('*') && lvl > R.level && !covered) { R.levelAt = performance.now(); if (R.motion === 'full' && !R.inside) R.waveAt = R.levelAt; }
      R.level = lvl;
    }
    if (topics.has('*')) { R.stage.finish(); this._readChanges(); }
  },

  /** A new level finishes everything that grows: a front of light runs out over the farm from the last deed, and every crop,
   *  tree and animal is ready when it gets there. `ids`: what changed; `did`: what the farmer had in hand (shows at once). */
  _levelWave(ids, did, t) {
    const list = [];
    for (const id of ids) {
      if (did.has(id) || R.stage.held(id)) continue;
      const p = R.objects.worldPosOf(id) || call(R.animals, 'positionOf', id);
      if (p) list.push(Object.assign(p, { id }));
    }
    const c = R.cam.get();
    let from = null;
    for (const id of did) from = R.objects.worldPosOf(id) || from;
    // the deed, when it is on the screen; else the middle of the view
    if (!from || Math.hypot(from.x - c.tx, from.z - c.tz) > 16) from = new THREE.Vector3(c.tx, 0, c.tz);
    const times = rollOut(list, from);
    const lit = R.waveAt === R.levelAt;          // no light under reduced motion or in the farmhouse: only a few things a frame
    for (const [p, ms] of times) R.stage.hold(p.id, lit ? t + ms : t);
    if (lit) R.stage.at(t + 1, () => R.fx.levelWave(from, times, WAVE, (performance.now() - t) / 1000));   // the next frame: this one is full
    dirty = true;
  },
  /** A stroke runs, or a new level has just come: the farm-wide reads come one a frame. */
  _busy(t = performance.now()) { return R.hurried || (R.levelAt > 0 && t - R.levelAt < WAVE.star); },
  /** Ms until the star of a new level may come: the light over the farm goes first (0: no light, or it has passed). */
  levelWave() { return R && R.waveAt ? Math.max(0, R.waveAt + WAVE.star - performance.now()) : 0; },

  /** Draw these objects as the farm has them now (they were held back for a moment that is here, or is not needed). */
  _show(list) {
    const ids = new Set(list); const tops = new Set(['objects']);
    R.objects.sync(ids, tops, R.state);
    call(R.animals, 'sync', ids, tops, R.state);
    dirty = true;
  },

  /** The held things whose moment has come, as many as this frame has time for (the first ones always). */
  _showDue(t) {
    const late = R.stage.due(t - SHOW.late);
    if (late) this._show(late);
    for (let list = R.stage.due(t, SHOW.n); list; list = performance.now() - t < SHOW.ms ? R.stage.due(t, SHOW.n) : null) this._show(list);
  },

  /** Read what changed since the last frame. What a stroke changes (plots, the animals, the ground) is read at once; what
   *  only looks over the whole farm for news of its own (the places, the visitors) waits until the finger is up, at most
   *  LATE_MS, and then comes one a frame (v2: those scans were a sixth of a stroke's frame). */
  _readChanges(acts = null) {
    const c = R.stage.changes();
    if (!c) return;
    const { topics } = c;
    let { ids } = c;
    R.ground.setKeepOut(yardLayout(R.state).keepOut);
    R.ground.sync(ids, topics, R.state);
    if (R.levelAt && R.levelAt !== R.leveled) {
      R.leveled = R.levelAt;
      if (!topics.has('*')) this._levelWave(ids, new Set((acts ?? []).flatMap((a) => a.items.map(([ev]) => ev.id))), performance.now());
    }
    if (R.stage.holding && !topics.has('*')) ids = new Set([...ids].filter((id) => !R.stage.held(id)));   // a machine is on its way there
    R.objects.sync(ids, topics, R.state);
    call(R.animals, 'sync', ids, topics, R.state);
    if (R.interior) R.interior.sync(ids, topics, R.state, R.clockOverride ?? R.now());
    if (topics.has('expansions') || topics.has('restore') || topics.has('xp') || topics.has('*')) R.cam.setBounds(this._camBounds());
    R.beautyDirty = true;
    if (topics.has('machines') && !R.arriving) this._machines();   // bought just now: its first run drives too
    if (topics.has('*') || topics.has('meta')) R.skyAt = 0;
    if (R.late) { for (const id of ids) R.late.ids.add(id); for (const k of topics) R.late.topics.add(k); }
    else R.late = { ids, topics, since: performance.now(), next: 0 };
    if (!this._busy() || topics.has('*')) this._readLate(true);
    dirty = true;
  },
  /** One round over the farm-wide readers with the changes gathered so far (new ones wait for the next round). */
  _readLate(all = false) {
    if (!R.round) { R.round = R.late; R.late = null; }
    const L = R.round;
    if (!L) return;
    const wnow = R.clockOverride ?? R.now();
    const jobs = [
      () => { if (L.topics.has('players') || L.topics.has('*')) R.avatars.setPlayers(R.state.players, undefined, (pid) => spawnAt(R.state, pid)); },
      // `duel`: the duel crown on the winner's head refreshes with farm.duel (avatars-view reads it in setSeats)
      () => { if (L.topics.has('coop') || L.topics.has('objects') || L.topics.has('duel') || L.topics.has('*')) call(R.avatars, 'setSeats', R.state.farm.coop?.bench || {}, R.state); },
      () => call(R.life, 'sync', L.ids, L.topics, R.state),
      () => call(R.baths, 'sync', L.ids, L.topics, R.state),
      () => call(R.frogs, 'sync', L.ids, L.topics, R.state),
      () => R.crates.sync(L.ids, L.topics, R.state, R.now()),
      () => R.gifts.sync(L.ids, L.topics, R.state, R.now()),
      ...R.world.map((m) => () => m.sync(L.ids, L.topics, R.state, wnow)),
      () => { if (L.topics.has('expansions') || L.topics.has('restore') || L.topics.has('*')) R.ground.setFeatures(R.land.owners()); },
    ];
    do jobs[L.next++](); while (all && L.next < jobs.length);
    if (L.next >= jobs.length) R.round = null;
    if (all && R.late) this._readLate(true);
  },

  /** A stroke is running (the controller says so): everything that can wait for the finger does. */
  hurry(on) { if (R) { R.hurried = on === true; R.fx.setFew(R.hurried); dirty = true; } },

  pick(ndc) {
    if (!R || R.inside) return null;
    const p = this._pickPointer(ndc);
    // wave 4b: a loot crate picked by its tile is flagged like one picked by its box (picking.js)
    if (p && p.kind === 'object' && !p.crate && R.crates.has(p.id)) p.crate = true;
    // release 1.0 (features D1): a surprise gift box (content kind 'gift', drawn by life-feel's gift-view) is flagged too
    if (p && p.kind === 'object' && !p.gift) {
      const o = R.state && Object.hasOwn(R.state.farm.objects, p.id) ? R.state.farm.objects[p.id] : null;
      if (o && defOf(o.def)?.kind === 'gift') p.gift = true;
    }
    // hover is the wind: my cursor parts the crops; the hovered object lifts a little
    if (p) cursors.setA(p.px * TILE_M, p.pz * TILE_M, true);
    else cursors.setA(null, null, false);
    R.objects.hover(p && p.kind === 'object' ? p.id : null);
    call(R.life, 'hover', p);
    // a note pinned to the tile under the cursor (additive pick field: the controller opens it on a click)
    if (p) { const n = R.objects.noteAt(p.x, p.z); if (n) p.note = n; }
    R.lastPick = p;
    R.inputAt = performance.now();            // pointer input: interactive frame rate (60 fps + the 2 s tail)
    dirty = true;
    return p;
  },

  /** (v2, S10) What a finger (or the mouse button) holds down gives, from the touch itself: a pick, or null = let go. */
  press(p) {
    if (!R || R.inside) return;
    const id = p && p.kind === 'object' && !p.crate ? p.id : null;
    if (id && R.stage.free(id)) this._show([id]);
    R.objects.press(id);
    call(R.animals, 'press', id);
    dirty = true;
    if (R.loop) R.loop.kick();
  },

  /** (v2, S1) The exact pick with no trace: no hover lift, no wind, no finger rings, no frame asked for. A stroke asks
   *  it for the points between two frames; the last one goes through pick(). */
  probe(ndc) { return R && !R.inside && ndc ? R.pick(R.state, ndc) : null; },

  /** The pick under a pointer (mobile wave): exact for a mouse and while a build ghost shows (placement is to the
   *  tile; the controller lifts the ghost above the finger itself); a finger elsewhere gets the tolerance rings. */
  _pickPointer(ndc) {
    const finger = R.ptrType === 'touch' || R.ptrType === 'pen';
    if (!finger || R.ghostDef || !ndc || !R.rect || !(R.rect.height > 0)) return R.pick(R.state, ndc);
    return pickNear((n) => R.pick(R.state, n), ndc, { w: R.rect.width, h: R.rect.height }, { accept: fingerTarget });
  },

  /** The input lane may say which pointer drives the next picks (the view also watches pointer events itself). */
  setPointer(kind) { if (R && (kind === 'touch' || kind === 'mouse' || kind === 'pen')) R.ptrType = kind; },
  /** The finger constants (mobile wave): the tolerance rings in CSS px. */
  get touch() { return { radii: [...TOUCH_PICK.radii] }; },

  /** Canvas size, orientation and pixel ratio, without a reload (mobile wave). */
  _watchViewport(canvas) {
    let queued = false;
    const resize = () => {
      queued = false;
      if (!R) return;
      R.sizeDue = false;
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      if (!(w > 0) || !(h > 0)) return;
      const pr = Math.min(window.devicePixelRatio || 1, R.q.pixelRatio);
      const prChanged = Math.abs(R.renderer.getPixelRatio() - pr) > 1e-3;
      if (prChanged) R.renderer.setPixelRatio(pr);
      if (prChanged || w !== R.cssW || h !== R.cssH) {
        R.renderer.setSize(w, h, false);
        R.cam.resize(w / h, { w, h });
        if (R.interior) R.interior.resize(w / h);
        R.cssW = w; R.cssH = h;
      }
      R.rect = canvas.getBoundingClientRect();
      dirty = true;
      if (R.loop && R.loop.wake) R.loop.wake();
    };
    // a turned phone, a keyboard, the browser's bar: the loop's next frame takes the new size and draws it
    const later = () => {
      if (R?.loop && !R.loop.paused()) { R.sizeDue = true; dirty = true; R.loop.kick(); } else if (!queued) { queued = true; requestAnimationFrame(resize); }
    };
    R.resize = resize;
    window.addEventListener('resize', later);
    // iOS reports the old size for a moment after a turn: look again once the rotation has settled
    window.addEventListener('orientationchange', () => { later(); setTimeout(later, 250); setTimeout(later, 700); });
    const vv = window.visualViewport;
    if (vv) { vv.addEventListener('resize', later); vv.addEventListener('scroll', () => { if (R) R.rect = canvas.getBoundingClientRect(); }); }
    if (typeof ResizeObserver === 'function') { try { new ResizeObserver(later).observe(canvas); } catch { /* not an element */ } }
    // a DPR change (zoom, a monitor swap): the query matches only the current ratio, so re-arm it each time
    const watchDpr = () => {
      if (typeof matchMedia !== 'function') return;
      try {
        const mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        mq.addEventListener('change', () => { later(); watchDpr(); }, { once: true });
      } catch { /* old browser */ }
    };
    watchDpr();
    resize();
  },

  /** Which pointer drives the picks, a finger that stops the glide, and the hover that settles after a finger lifts
   *  (mobile wave). Passive listeners only: the controller owns the gestures. */
  _watchPointer(canvas) {
    // (the controller clears its highlight itself when the finger lifts; these two only the view knows about)
    const clearHover = () => {
      R.clearAt = null;
      if (!R || R.touches.size) return;
      R.objects.hover(null);
      cursors.setA(null, null, false);
      call(R.life, 'hover', null);
      dirty = true;
    };
    // T3-7: half a minute in the Market is not an empty room (the farm stood at two frames a second after it)
    const seen = () => { if (R?.loop) R.loop.seen(); };
    // capture phase on window: runs before the controller's own canvas listeners, so its picks see the right kind
    window.addEventListener('pointerdown', (e) => {
      if (!R) return;
      seen();
      R.ptrType = e.pointerType || 'mouse';
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (R.clearAt) { clearTimeout(R.clearAt); R.clearAt = null; }
      if (e.isPrimary) R.touches.clear();             // a new first finger: any up we never saw is over
      R.touches.add(e.pointerId);
      R.cam.stop();                                   // a finger on the glass stops the glide
    }, { capture: true, passive: true });
    window.addEventListener('pointermove', (e) => { seen(); if (R && e.pointerType) R.ptrType = e.pointerType; }, { capture: true, passive: true });
    window.addEventListener('keydown', seen, { capture: true, passive: true });
    // bubble phase: after the controller's release; the hover lift and the hand's wind settle once every finger is up
    const up = (e) => {
      if (!R || !R.touches.delete(e.pointerId) || R.touches.size) return;
      R.cam.release();                                // nothing holds the farm any more (the controller says so too)
      dirty = true;
      R.clearAt = setTimeout(clearHover, 140);
    };
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', up, { passive: true });
  },

  /** A lost WebGL context (a phone under memory pressure, a backgrounded tab): pause, and resume when the browser
   *  restores it; three re-creates every GPU resource from its CPU copy on first use (mobile wave). */
  _watchContext(canvas) {
    const gl = R.renderer.getContext();
    const loseExt = gl && typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_lose_context') : null;
    let waited = 0;
    let timer = null;
    const watch = () => {
      timer = null;
      if (!R || !R.contextLost) return;
      if (typeof document === 'undefined' || !document.hidden) waited += 1000;
      if (waited === 5000 && loseExt) { try { loseExt.restoreContext(); } catch { /* only for a context it lost itself */ } }
      if (waited >= 10_000) {
        let last = 0;
        try { last = Number(sessionStorage.getItem('hh.glReload')) || 0; } catch { /* storage blocked */ }
        if (Date.now() - last > 120_000) {
          try { sessionStorage.setItem('hh.glReload', String(Date.now())); } catch { /* storage blocked */ }
          console.warn('WebGL context not restored after 10 s: reloading');
          location.reload();
          return;
        }
      }
      timer = setTimeout(watch, 1000);
    };
    canvas.addEventListener('webglcontextlost', () => {
      // three's own listener prevents the default, which is what allows a restore
      if (!R) return;
      R.contextLost = true;
      R.lost++;
      if (R.loop) R.loop.pause('lost');
      waited = 0;
      if (!timer) timer = setTimeout(watch, 1000);
    }, false);
    canvas.addEventListener('webglcontextrestored', () => {
      if (!R) return;
      R.contextLost = false;
      if (timer) { clearTimeout(timer); timer = null; }
      // GPU queries of the old context are gone; every texture, buffer, target and program re-uploads on first use
      R.gpuTimer = createGpuTimer(R.renderer);
      R.lastFed = 0;
      applyTier(R.renderer, R.sun, R.tier, R.profile.kind, this._lookKnobs());
      R.ladder.restart();
      R.shadowDirty = true;
      R.cullDirty = true;
      R.lastCam = null;
      R.cssW = 0;
      if (R.resize) R.resize();
      dirty = true;
      if (R.loop) { R.loop.resume('lost'); R.loop.kick(); }
    }, false);
  },

  ghost: {
    show(defId, rot) {
      // wave 4b: moving a grown home shows its whole paddock (its own size and model), not the def's small pen
      R.ghost.show(defId, rot, view._movedLook(defId));
      R.ghostDef = defId; R.ghostRot = rot || 0;
      R.objects.setSetGlow(defId, null);
      dirty = true;
    },
    hide() {
      R.ghost.hide();
      R.ghostDef = null;
      R.objects.setSetGlow(null);
      R.ground.gridFocus(null, null);
      if (R.blocker) { R.objects.tint(R.blocker, null); R.blocker = null; }
      dirty = true;
    },
    /** The copies a decor-set spot would join (the client's `build` event `set.ids`); null clears. */
    setIds(ids) {
      if (!R || !R.ghostDef) return;
      R.objects.setSetGlow(R.ghostDef, R.ghost.centre, Array.isArray(ids) ? ids : null);
      dirty = true;
    },
    update(tile, valid, reason, blockerId) {
      R.ghost.update(tile, valid, reason);
      const g = R.ghost.centre;
      R.ground.gridFocus(g ? g.x : null, g ? g.z : null);
      if (R.ghostDef) R.objects.setSetGlow(R.ghostDef, g);
      const b = !valid && blockerId ? blockerId : null;
      if (b !== R.blocker) {
        if (R.blocker) R.objects.tint(R.blocker, null);
        if (b) R.objects.tint(b, '#FF8A80');
        R.blocker = b;
      }
      dirty = true;
    },
  },

  highlight(tiles, style) { if (R) { R.ground.highlight(tiles || [], style); dirty = true; } },
  /** Release 1.0 (additive; ui-shell P-05, M9): a soft breathing ring on each tile [[x, z], ...] (tiles), independent of
   *  highlight(); null or [] clears it (no draw call while empty). */
  pulse(tiles) {
    if (!R) return;
    const list = Array.isArray(tiles) ? tiles.filter((t) => Array.isArray(t) && Number.isFinite(t[0]) && Number.isFinite(t[1])) : [];
    R.pulse.set(list.map(([x, z]) => ({ x: (x + 0.5) * TILE_M, z: (z + 0.5) * TILE_M, r: TILE_M * 0.62, k: 1 })));
    R.pulseOn = list.length > 0;
    dirty = true;
  },
  /** The tool in hand (additive, wave 2): the water pins are loud only while the Watering Can is out. */
  setTool(id) { if (R) { R.objects.setTool(typeof id === 'string' ? id : null); dirty = true; } },
  grid(visible) { if (R) { R.ground.grid(Boolean(visible)); dirty = true; } },
  objects: {
    hidden(id, hidden) {
      if (!R) return;
      R.objects.hidden(id, Boolean(hidden));
      // the object being moved (wave 4b): a ghost of its def already up re-reads its size (the order of the calls is free)
      if (hidden) R.movedId = id; else if (R.movedId === id) R.movedId = null;
      if (R.ghostDef) R.ghost.show(R.ghostDef, R.ghostRot || 0, view._movedLook(R.ghostDef));
      dirty = true;
    },
    /** Wave 4 (wish 8): swing the Barn's doors open (or shut); they close by themselves after a few seconds. */
    doors(id, open = true) {
      if (!R) return false;
      const ok = call(R.objects, 'doors', id, open !== false) || false;
      if (ok) { dirty = true; if (R.loop) R.loop.kick(); }
      return ok;
    },
  },
  /** What the object being moved looks like, when it has `defId`: its size, the model it stands there with (a grown tree, a
   *  barn at its level, a grown home) and its scale (an old tree). */
  _movedLook(defId) {
    const id = R && R.movedId;
    const o = id && R.state && Object.hasOwn(R.state.farm.objects, id) ? R.state.farm.objects[id] : null;
    if (!o || o.def !== defId) return null;
    const def = defOf(defId);
    const t = homeTier(o, def);
    const ins = R.objects.inspect(id);
    return { size: [def.size[0] + t, def.size[1] + t], key: ins && ins.key, scale: def.kind === 'tree' ? treeScale(o) : 1 };
  },
  /** Wave 4 (wish F): does owned tile (x, z) still show wild tufts the Hand can pull? */
  weedAt(x, z) { return Boolean(R && call(R.ground, 'weedAt', x, z)); },
  setQuality(q, { keepMode = false } = {}) {
    if (!R) return;
    // 'eco' (GDD §7.5): the low tier, 20 fps ambient and 30 fps while interacting: the coolest the farm can run
    if (!keepMode) { R.eco = q === 'eco'; R.tierMode = q === 'auto' ? 'auto' : 'fixed'; }
    if (q === 'eco') q = 'low';
    const t = QUALITY[q] ? q : (q === 'auto' ? R.tier : 'high');
    R.tier = t;
    R.ladder.restart();
    R.q = { ...qualityOf(t, R.profile.kind), ...this._lookKnobs() };
    applyTier(R.renderer, R.sun, t, R.profile.kind, this._lookKnobs(), false);
    R.ground.setQuality(R.q.tufts);
    R.ground.grass.setOn(R.q.grass);
    call(R.fx, 'setQuality', R.q.particles);
    call(R.life, 'setQuality', R.q.life);
    call(R.frogs, 'setQuality', R.q.life);
    call(R.animals, 'setSkinnedMax', R.q.skinned);
    R.lod = createLod();                         // the zoom band is re-read with the tier's LOD scale next tick
    R.skyAt = 0;                                 // blob shadows follow the shadow map's switch
    R.shadowDirty = true;
    dirty = true;
  },
  setMotion(mode) {
    if (!R) return;
    const m = mode === 'still' || mode === 'reduced' ? mode : 'full';
    R.motion = m;
    R.cam.setMotion(m);                          // QA r1 R-06: "Show me" and the NOW card cut, not glide
    R.objects.setMotion(m);
    R.badges.setMotion(m);
    call(R.animals, 'setMotion', m);
    call(R.avatars, 'setMotion', m);
    call(R.fx, 'setMotion', m);
    dirty = true;
  },
  setDayCycle(mode) {
    if (!R) return;
    R.dayMode = mode === 'day' || mode === 'real' ? mode : 'cycle';
    R.skyAt = 0;
    dirty = true;
  },
  setWeather(kind) { if (R) { R.weather.force(kind || null); R.skyAt = 0; dirty = true; } },
  setClock(ms) { if (R) { R.clockOverride = Number.isFinite(ms) ? ms : null; R.skyAt = 0; dirty = true; } },
  setSeason(name) { if (R) { R.seasonOverride = SEASON_INDEX[name] !== undefined ? name : null; R.seasonAt = 0; dirty = true; } },
  async capture() {
    if (!R) return null;
    const pr = R.renderer.getPixelRatio();
    R.renderer.setPixelRatio(pr * 2);
    const w = R.canvas.clientWidth || window.innerWidth;
    const h = R.canvas.clientHeight || window.innerHeight;
    R.renderer.setSize(w, h, false);
    const draw = () => (R.inside ? R.renderer.render(R.interior.scene, R.interior.camera) : R.renderer.render(R.scene, R.cam.camera));
    draw();
    // toBlob copies the picture at once and packs it for up to a second: the farm gets its own size back before the next frame
    // (QA r3: it ran at four times the pixels until the file was ready)
    const blob = new Promise((resolve) => R.canvas.toBlob((b) => resolve(b), 'image/png'));
    R.renderer.setPixelRatio(pr);
    R.renderer.setSize(w, h, false);
    draw();
    dirty = true;
    return blob;
  },

  partner: {
    update(rows, ts) {
      if (!R) return;
      R.avatars.presence(rows, ts);
      dirty = true;                             // the partner moved: a resting (or sleeping) loop looks at once
      // the partner's cursor is the second hand of wind (rows: [pid, x, z, f, a, cx, cz, ...], tiles)
      for (const r of rows || []) {
        if (!Array.isArray(r) || r[0] === R.me) continue;
        const cx = r[5]; const cz = r[6];
        if (Number.isFinite(cx) && Number.isFinite(cz)) cursors.setB(cx * TILE_M, cz * TILE_M, R.partnerOn.get(r[0]) !== false);
      }
    },
    ghost(pid, g) { R.avatars.ghost(pid, g); dirty = true; },
    online(pid, on) {
      R.avatars.setOnline(pid, on);
      R.partnerOn.set(pid, Boolean(on));
      if (!on) cursors.setB(null, null, false);
      dirty = true;
    },
    pose(pid) { return R.avatars.poseOf(pid); },
  },

  me: {
    update(pose) { R.avatars.me(pose); dirty = true; },
  },

  fx: {
    /** These items' icons are needed soon (v2): a harvest flies as its own picture from the first one on. */
    preload(ids) { if (R) R.fx.preload(ids); },
    /** A short text floating at a tile point ({ x, z } tiles, the object's centre): a refusal's reason (ui-shell P-07,
     *  S7; life-feel's fx.float draws it). Additive. */
    float(worldPos, text, opts = {}) {
      if (!R || !worldPos || !text || !Number.isFinite(worldPos.x) || !Number.isFinite(worldPos.z)) return;
      call(R.fx, 'float', new THREE.Vector3(worldPos.x * TILE_M, 1.2, worldPos.z * TILE_M), String(text), { color: '#3E2612', ...opts });
      dirty = true;
    },
    /** v2: what an act did is drawn with the next frame, never in the task that did it (stage.js); a place or a button given
     *  by the caller is where it is only now, so that one plays at once. */
    play(event, worldPos, meta = {}) {
      if (!R || !event) return;
      if (worldPos || meta.from) { if (R.state) view._readChanges(); view._play(event, worldPos, meta); return; }
      R.stage.push(event, meta);
      dirty = true;
    },
    /** v2: a pull over the field ended: light over the plots it did, one number for all of them. */
    fieldWave() { if (R && !R.inside) { dirty = true; R.stage.at(performance.now() + 90, () => R.fx.fieldWave()); } },
  },
  /** A frame of the stage: who did what (that may hold objects), then the changes, then the show. */
  _stageStep() {
    const S = R.stage;
    const t = performance.now();
    const acts = S.acts();
    for (const a of acts) if (a.head?.e === 'machineRun') this._planRun(a, t);
    this._showDue(t);
    // a new level changes the whole farm: the deed's own show has this frame, what changed has the next (QA round 0-11)
    if (acts.length && R.levelAt !== R.leveled && !R.levelActs) R.levelActs = acts;
    else { this._readChanges([...(R.levelActs ?? []), ...acts]); R.levelActs = null; }
    if (R.round || (R.late && t - R.late.since > (R.hurried ? LATE_MS : 0))) this._readLate(!this._busy(t));
    for (const a of acts) this._playAct(a, t);
    if (S.running) S.step(t);
  },
  /** A machine's run is drawn by the machine (machines-view.js) once that is loaded; its plots change as it reaches them. */
  _planRun(act, t) {
    if (!R.machines) { if (Object.hasOwn(MACHINE_KEYS, act.head.id)) this._machines(); return; }
    if (R.motion === 'full' && !R.inside && !covered) { act.shown = R.machines.run(act, t); if (act.shown) dirty = true; }
  },
  /** Is a machine out, or its last words still up? (The cards wait for it: panels/shed.js.) */
  get machineBusy() { return Boolean(R?.machines?.busy); },
  /** The farmer sent a machine: the view goes along to `near`, its next stop of `list` (all that are left), when that stands
   *  out of sight, under the bars or where the news lines run (QA r1 N-5: a run ended off the screen).
   *  The last one needs room for the words over it. */
  _seeWork(list, near) {
    if (!R.rect) return;
    const i = R.insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const s = toScreenM(near.x * TILE_M, near.z * TILE_M, 0);
    const [side, top] = list.length > 1 ? [16, 40] : [Math.min(130, (R.rect.width - i.left - i.right) * 0.4), 90];
    if (s.visible && s.x > i.left + side && s.x < R.rect.width - i.right - side && s.y > i.top + top && s.y < R.rect.height - i.bottom - 84) return;
    const field = list.filter((p) => Math.hypot(p.x - near.x, p.z - near.z) < 7);
    this.focus(field.reduce((n, p) => n + p.x, 0) / field.length, field.reduce((n, p) => n + p.z, 0) / field.length);
  },
  /** The machines' models and their show, loaded once the farm owns one (nothing of it is on the way to the first frame). */
  _machines() {
    const own = Object.keys(R?.state?.farm.machines ?? {}).filter((id) => Object.hasOwn(MACHINE_KEYS, id));
    if (!own.length) return;
    if (R.machines) { R.machines.preload(own); return; }
    if (R.machinesAsked) return;
    R.machinesAsked = true;
    const r = R;
    import('./machines-view.js').then((m) => {
      if (R !== r) return;
      R.machines = m.createMachinesView({ layer: R.layers.fx, fx: R.fx, stage: R.stage, state: () => R.state,
        look: (list, near) => this._seeWork(list, near), spotOf: (id) => call(R.yard, 'spotOf', id) || null, park: (id, on) => call(R.yard, 'hide', id, on),
        play: (items, act) => this._playAct({ ...act, head: null, items, shown: false, machine: true }, performance.now()) });
      R.machines.preload(own);
    }, () => { R.machinesAsked = false; });
  },
  /** One act: its harvest is one show; a wave (the Golden Can, the Farmhand) one event with places; the rest one by one. */
  _playAct(act, t) {
    if (act.shown) return;                       // the machine plays it as it gets there
    if (act.head && MASS_HEADS.has(act.head.e)) { this._playMass(act); return; }
    void t;
    const reaped = [];
    const at = new Map();
    for (const [ev, meta] of act.items) {
      if (ev.e === 'harvested' && ev.id) {
        const pos = R.objects.worldPosOf(ev.id);
        if (pos) { at.set(ev.id, reaped.length); reaped.push({ ev, pos }); continue; }
      }
      // planted again in the same act: the harvest's own show says it
      if (ev.e === 'planted' && at.has(ev.id)) { reaped[at.get(ev.id)].planted = true; R.fx.preload(ev.crop); continue; }
      this._play(ev, null, act.machine ? { ...meta, machine: true } : meta);
    }
    if (reaped.length) {
      if (!act.machine) call(R.avatars, 'onEvent', reaped.at(-1).ev, act.meta);
      R.fx.harvestRun(reaped, { by: act.by, local: act.local });
      if (R.state?.farm?.relics && Object.hasOwn(R.state.farm.relics, 'lucky_clover')) {
        for (const r of reaped) if (r.ev.ribbon) R.fx.play({ e: 'luckyClover', id: r.ev.id }, r.pos, act.meta);
      }
    }
    if (act.head) this._play(act.head, null, act.meta);
  },
  /** One feedback event (see fx.play). */
  _play(event, worldPos, meta = {}) {
    if (!R || !event) return;
    {
      let pos = null;
      // a loot crate's opening / store starts in its own view (the object has already left the state) and gives its place
      const cpos = R.crates.onEvent(event, meta);
      // a surprise's box pops in (keepsake) or opens (giftOpened: the object has already left the state) and gives its place
      const gpos = R.gifts.onEvent(event, meta);
      if (worldPos) pos = new THREE.Vector3(worldPos.x * TILE_M, 0, worldPos.z * TILE_M);
      else if (cpos) pos = cpos;
      else if (gpos) pos = gpos;
      else if (R.yard.onEvent(event)) pos = R.yard.onEvent(event);
      else if (event.id) pos = R.objects.worldPosOf(event.id) || call(R.animals, 'positionOf', event.id) || null;
      if (event.e === 'bloomed' && R.waveAt && performance.now() - R.waveAt < 6000) return;   // the light already went over it
      if (!pos && (event.e === 'levelUp' || event.e === 'bloomed' || event.e === 'goldenHour' || event.e === 'relicBought')) { const c = R.cam.get(); pos = new THREE.Vector3(c.tx, 0, c.tz); }
      // the Time Turner (wave 4b): a golden swirl over every workshop it finished
      if (event.e === 'timeTurned' && Array.isArray(event.ids)) event = { ...event, positions: event.ids.map((i) => R.objects.worldPosOf(i)).filter(Boolean) };
      // a completed decor set glows under each of its pieces (fx.js reads ev.positions, metres)
      if (event.e === 'decorSet' && Array.isArray(event.ids)) {
        event = { ...event, positions: event.ids.map((i) => R.objects.worldPosOf(i)).filter(Boolean) };
        if (!pos && event.positions.length) pos = event.positions[0].clone();
      }
      // the Level-up Bloom: a sparkle wave over every crop, tree and animal it finished (an animal where it stands now)
      if (event.e === 'bloomed' && Array.isArray(event.ids)) {
        event = { ...event, positions: event.ids.map((i) => R.objects.worldPosOf(i) || call(R.animals, 'positionOf', i)).filter(Boolean) };
      }
      if (event.e === 'invalid' && event.id) R.objects.shake(event.id);
      if (TREE_EVENTS.has(event.e) && event.id) R.objects.shake(event.id, 'tree');
      if (event.e === 'goldenHour' && Number.isFinite(event.until)) R.skyAt = 0;
      // a "Cook together" press waits for the partner: a heart over the building until it is joined or runs out
      if (event.e === 'duetPressed' && event.id) { R.duets.set(event.id, Number.isFinite(event.until) ? event.until : R.now() + 60_000); R.objects.marker(event.id, 'duet', true); }
      if ((event.e === 'duet' || (event.e === 'queued' && event.duet)) && event.id && R.duets.delete(event.id)) R.objects.marker(event.id, 'duet', false);
      // a cast or a catch at the fishing dock rings the pond where the float went in (wave 3)
      if (R.land.onEvent(event)) dirty = true;
      call(R.animals, 'onEvent', event, meta);
      if (!meta.machine) call(R.avatars, 'onEvent', event, meta);
      R.fx.play(event, pos, meta);
      // the Lucky Clover (wave 4b relic): every blue ribbon while the farm owns it shows its little clover burst
      if (pos && (event.ribbon || event.blueRibbon || event.e === 'blueRibbon') && R.state?.farm?.relics && Object.hasOwn(R.state.farm.relics, 'lucky_clover')) {
        R.fx.play({ e: 'luckyClover', id: event.id }, pos, meta);
      }
      dirty = true;
    }
  },
  /** A mass action (the Golden Watering Can, the Farmhand) emits one event per crop or animal and then its own (wave 4b):
   *  played as one wave, not 80 floats. */
  _playMass(act) {
    const list = act.items; const ev = act.head; const { meta } = act;
    // where it starts: the farmer who did it (else the view's centre); every crop / animal by its distance from there
    const by = ev.by ?? meta.by;
    const p0 = by ? call(R.avatars, 'poseOf', by) : null;
    const c = R.cam.get();
    const ox = p0 && Number.isFinite(p0.x) ? p0.x * TILE_M : c.tx; const oz = p0 && Number.isFinite(p0.z) ? p0.z * TILE_M : c.tz;
    const positions = [];
    const items = {};
    for (const [e, m] of list) {
      if (!MASS_EACH.has(e.e)) { view._play(e, null, m); continue; }
      if (!e.id) continue;
      const p = R.objects.worldPosOf(e.id) || call(R.animals, 'positionOf', e.id);
      if (p && !positions.some((q) => q.id === e.id)) {
        positions.push(Object.assign(p, { id: e.id, d: Math.hypot(p.x - ox, p.z - oz) }));
      }
      if (e.e === 'collected') { const it = e.product || e.item; if (it) items[it] = (items[it] || 0) + (e.qty ?? 1); }
    }
    positions.sort((a, b) => a.d - b.d);
    view._play({ ...ev, positions, items, n: ev.n ?? positions.length }, positions.length ? null : { x: ox / TILE_M, z: oz / TILE_M }, { ...meta, by });
  },

  /** v2: the things outside the fence, for the lanes that drive or link to them (yard-view.js FOR OTHER LANES). */
  yard: {
    spotOf: (id) => (R ? R.yard.spotOf(id) : null),
    hide: (id, on) => { if (R) R.yard.hide(id, on); },
    ids: () => (R ? R.yard.ids() : []),
    seenWagon: (day) => { if (R) R.yard.seenWagon(day); },
    /** Glide to a thing of the yard ("Show me"). Returns false when it stands nowhere. */
    show: (id, { pop = false } = {}) => { const s = R ? R.yard.spotOf(id) : null; if (s) { view.focus(s.x, s.z); if (pop && R.motion === 'full') R.yard.pop(id); } return Boolean(s); },
  },

  /** (additive, wave 3) The seats on an owned pond's dock, in tiles with the facing yaw, for the client's fishing walk
   * when a panel (not the place pick) starts it: [{ x, z, f }] (none for a pond the world draws no dock at). */
  fishingSeats(pond) {
    if (pond !== 'willow_pond') return [];
    return dockSeats().map((q) => ({ x: q.x / TILE_M, z: q.z / TILE_M, f: q.face }));
  },

  focus(x, z) {
    // mobile wave: with HUD insets the point lands in the middle of the free part of the screen, not under the HUD
    const off = this._insetShift();
    R.cam.focus(x + off.x, z + off.z);
    dirty = true;
  },
  /** The HUD's insets in force ({ top, right, bottom, left } CSS px) or null: known, never measured here (v2). */
  get insets() { return R ? R.insets ?? null : null; },

  /** How much of each screen edge the HUD covers (CSS px; ui.layout.insets()): view.focus centres in the rest. */
  setInsets(ins) {
    if (!R) return;
    const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    R.insets = ins ? { top: n(ins.top), right: n(ins.right), bottom: n(ins.bottom), left: n(ins.left) } : null;
    const bars = R.insets && Array.isArray(ins.side) ? { right: R.insets.right, side: ins.side } : null;
    R.avatars?.setBars?.(bars);
    R.animals?.nameTags?.()?.setBars?.(bars);
    // the first ones: centre it in the free part. v2: and again while the painting covers the farm, as Grandma's card
    // comes to its size (openAt says no as soon as a farmer moved the view)
    if (R.insets && R.state && (!R.framed || covered || gate.ready === false)) { R.framed = true; this._openView(); }
  },

  /** The ground offset (tiles) from the screen centre to the centre of the free rectangle, for the current camera. */
  _insetShift() {
    const i = R.insets;
    const r = R.rect;
    if (!i || !r || !(r.width > 0) || !(r.height > 0)) return { x: 0, z: 0 };
    const fx = i.left + (r.width - i.left - i.right) / 2;
    const fy = i.top + (r.height - i.top - i.bottom) / 2;
    if (!(fx > 0 && fx < r.width && fy > 0 && fy < r.height)) return { x: 0, z: 0 };
    const a = R.pick(null, { x: 0, y: 0 });
    const b = R.pick(null, { x: (fx / r.width) * 2 - 1, y: -(fy / r.height) * 2 + 1 });
    return a && b ? { x: a.px - b.px, z: a.pz - b.pz } : { x: 0, z: 0 };
  },

  camera: {
    rotate(dir) { if (R.inside) R.interior.rotate(dir); else R.cam.rotate(dir); dirty = true; },
    /** `soft` (v2, S4): a finger holds the farm; past its edge the farm gives like rubber until release(). */
    pan(right, forward, soft = false) { if (R.inside) return; R.cam.pan(right * TILE_M, forward * TILE_M, soft === true); dirty = true; },
    /** (v2, S4) A finger touched the glass: a glide, a focus, a flight or the zoom's easing ends where it is. */
    stop() { if (R) { R.cam.stop(); dirty = true; } },
    /** (v2, S4) Two fingers spread or closed: 1:1 about the screen point `ndc`, no easing; release() ends the pinch. */
    pinch(factor, ndc = null) {
      if (!R) return;
      if (R.inside) { R.interior.zoom(factor); dirty = true; return; }
      const p = ndc && Number.isFinite(ndc.x) && Number.isFinite(ndc.y) ? R.pick(null, ndc) : null;
      R.cam.pinch(factor, p ? { x: p.px * TILE_M, z: p.pz * TILE_M } : null);
      R.inputAt = performance.now();
      dirty = true;
    },
    /** (v2, S4) The last finger left the glass: the farm springs back inside its edge, a moving pinch runs out. */
    release() { if (R) { R.cam.release(); dirty = true; if (R.loop) R.loop.kick(); } },
    /** (v2, S4) Fly through points { x, z, dist? } in tiles (dist: metres), `ms` for the whole way (none: by its length);
     *  every point lands in the middle of the part of the screen the HUD leaves free. A finger takes the view back. */
    flyTo(points, { ms = null } = {}) {
      if (!R || R.inside) return false;
      const off = view._insetShift();
      const d0 = R.cam.get().dist || 1;
      const list = (Array.isArray(points) ? points : [points]).filter(Boolean).map((p) => {
        const k = Number.isFinite(p.dist) ? p.dist / d0 : 1;
        return { ...p, x: p.x + off.x * k, z: p.z + off.z * k };
      });
      const ok = R.cam.flyTo(list, { ms });
      dirty = true;
      if (R.loop) R.loop.kick();
      return ok;
    },
    /** (v2, moments) One frame of a flight on the caller's clock: look at tile (x, z) from `dist` metres. False: no flight now. */
    ride(x, z, dist) {
      if (!R || R.inside) return false;
      dirty = true;
      return R.cam.ride(x, z, dist);
    },
    zoom(factor, ndc) {
      if (R.inside) { R.interior.zoom(factor); dirty = true; return; }
      let anchor = null;
      if (ndc && Number.isFinite(ndc.x) && Number.isFinite(ndc.y)) {
        const p = R.pick(null, ndc);
        if (p) anchor = { x: p.px * TILE_M, z: p.pz * TILE_M };
      }
      R.cam.zoom(factor, anchor);
      dirty = true;
    },
    get() { return { ...R.cam.get(), fov: CAM.fov }; },
    /** Wave 4 (wish H): free turn and tilt (radians); the room's camera only turns by quarters. */
    orbit(dYaw = 0, dPitch = 0) {
      if (!R || R.inside) return;
      R.cam.orbit(dYaw, dPitch);
      R.inputAt = performance.now();
      dirty = true;
    },
    resetOrbit() { if (R && !R.inside) { R.cam.resetOrbit(); dirty = true; if (R.loop) R.loop.kick(); } },
    /** A touch pan let go (mobile wave): glide on at (vx, vz) world tiles per second, easing out. */
    fling(vx, vz) {
      if (!R || !R.cam.fling({ vx: vx * TILE_M, vz: vz * TILE_M })) return false;
      R.glides++;
      dirty = true;
      if (R.loop) R.loop.kick();
      return true;
    },
  },

  /** The farmhouse interior (wave 3, GDD §5.9 #6): see the header. The room is built on the first enter. */
  interior: {
    live() { return Boolean(R && R.state && worldState.interiorView(R.state, R.now()).live); },
    get active() { return Boolean(R && R.inside); },
    async enter() {
      if (!R) return;
      if (!R.interior) {
        R.interior = createInterior({ renderer: R.renderer });
        R.interior.resize((R.cssW || 16) / (R.cssH || 9));
        if (R.state) R.interior.setState(R.state, { me: R.me, now: R.now() });
        try { await warmupCompile(R.renderer, R.interior.scene, R.interior.camera); } catch { /* compiles on first draw */ }
      }
      R.inside = true; R.fx.setDrawn(!R.inside);
      R.interior.focus();
      R.interior.greet();
      view._overlayInside(true);
      dirty = true;
      if (R.loop) R.loop.kick();
    },
    exit() {
      if (!R || !R.inside) return;
      R.inside = false; R.fx.setDrawn(!R.inside);
      R.interior.ghost(null);
      view._overlayInside(false);
      R.shadowDirty = true;
      dirty = true;
      if (R.loop) R.loop.kick();
    },
    pick(ndc) { return R && R.inside ? R.interior.pick(ndc) : null; },
    ghost(defId, at, valid = true) { if (R && R.interior) { R.interior.ghost(defId, at, valid); dirty = true; } },
    setPresent(pids) { if (R && R.interior) { R.interior.setPresent(pids); dirty = true; } },
    toScreen(x, y, z) {
      if (!R || !R.interior) return { x: 0, y: 0, visible: false };
      v3.set(x, y, z).project(R.interior.camera);
      const r = R.rect;
      return { x: (v3.x * 0.5 + 0.5) * r.width + r.left, y: (-v3.y * 0.5 + 0.5) * r.height + r.top, visible: v3.z < 1 && Math.abs(v3.x) <= 1.1 && Math.abs(v3.y) <= 1.1 };
    },
  },
  /** The farm's own DOM labels (nameplates, bubbles, pings) hide while the room is shown. */
  _overlayInside(on) {
    const ov = typeof document !== 'undefined' ? document.getElementById('overlay') : null;
    if (!ov) return;
    if (!document.getElementById('hh-inside-style')) {
      const st = document.createElement('style');
      st.id = 'hh-inside-style';
      st.textContent = '#overlay.hh-inside > :not(.hh-interior) { visibility: hidden !important; }';
      document.head.appendChild(st);
    }
    ov.classList.toggle('hh-inside', Boolean(on));
  },
  get animals() { return R ? R.animals : null; },
  /** Internals for dev tools and look-dev scripts only (never for game code). `worldState.setLivePredicate` previews
   *  a later milestone's places in look-dev; the game never calls it. */
  get _internals() { return R; },
  get avatars() { return R ? R.avatars : null; },
  /** Additive (hud lane, wave 4b): a farmer's head-and-shoulders portrait for the HUD chips and the slot picker
   *  (render/portrait.js), drawn once per look with this renderer. spec { pid, body?, color, avatar? } -> Promise<url | null>
   *  (null: no renderer yet or a lost context; the chip keeps its letter). */
  portrait(spec) { return R && !R.contextLost ? drawPortrait(R.renderer, spec) : Promise.resolve(null); },

  invalidate() { dirty = true; },

  /** Input happened (pointer, key, wheel) or a predicted change must show NOW: the very next animation frame,
   *  whatever the ambient cap, then the interactive rate for the 2 s tail (GDD §7.2: feedback in the same frame). */
  interact() { dirty = true; if (R && R.loop && R.loop.kick) R.loop.kick(); },

  /** Social presence shortcuts (render-life avatars / animals). */
  emote(pid, kind) { call(R?.avatars, 'emote', pid, kind); dirty = true; },
  ping(pid, x, z) { call(R?.avatars, 'ping', pid, x, z); dirty = true; },
  highFive(pidA, pidB) { call(R?.avatars, 'highFive', pidA, pidB); dirty = true; },
  pet(id) { call(R?.animals, 'pet', id); dirty = true; },

  onFrame(fn) { frameFns.add(fn); return () => frameFns.delete(fn); },

  toScreen(x, z, y = 0) { return toScreenM(x * TILE_M, z * TILE_M, y); },

  stats() {
    if (!R) return { fps: 0, calls: 0, triangles: 0 };
    const i = R.renderer.info.render;
    return {
      fps: R.fps, calls: i.calls, triangles: i.triangles, tier: R.tier, tierMode: R.tierMode, mode: R.mode,
      band: R.lod.band, shadowRenders: R.shadowRenders, weather: R.wx ? R.wx.kind : null,
      phase: R.sky0 ? R.sky0.phase : null, season: R.season || null, ...R.objects.stats(), badges: R.badges.count, scenery: R.scenery.count,
      world: { river: R.world[0].stats(), barge: R.world[1].stats(), fair: R.world[2].stats(), town: R.world[3].stats(), restoration: R.world[4].stats(), land: R.land.stats(), yard: R.yard.stats(), grandma: R.world[6].stats() },
      groundBootMs: GROUND_BOOT.detailMs, shadowRefreshMs: R.shadowMs || 0, shadowPassTris: R.shadowTris || 0,
      profile: R.profile.kind, gpu: R.profile.gpu, pixelRatio: R.renderer.getPixelRatio(), buffer: [R.canvas.width, R.canvas.height],
      contextLost: R.lost, glides: R.glides,
      rain: R.wx ? +(R.wx.rain || 0).toFixed(3) : 0, wet: R.wx ? +(R.wx.wet || 0).toFixed(3) : 0,
      rainStrength: R.wx ? +((R.wx.rain || 0) * (R.wx.strength ?? 1)).toFixed(3) : 0, puddle: R.wx ? +(R.wx.puddle || 0).toFixed(3) : 0, rainbow: R.wx ? +(R.wx.rainbow || 0).toFixed(3) : 0,
      nightLights: { lit: R.lamps ? R.lamps.n : 0, sources: R.objects.lampSources ? R.objects.lampSources().length : 0, k: +LOOK.uLampK.value.toFixed(2), glow: +LOOK.uGlow.value.toFixed(2) },
      frogs: call(R.frogs, 'stats') || null,                                       // wave 5: { frogs, visible, puddles }
      // release 1.0 (render-look): the first reveal (G12), the night halos (G8)
      ready: gate.ready, placeholders: R.state ? R.objects.placeholdersWhere((x, z) => this._nearView(x, z)) : null,
      halos: R.objects.halos && R.objects.halos.mesh.visible ? R.objects.halos.count : 0,
      pace: { ...R.pace.stats(), ...this._rates() }, look: { ...R.ladder.stats(), changes: R.lookChanges || 0, shadowMap: R.sun.castShadow ? R.sun.shadow.mapSize.x : 0 }, grass: R.ground.grass.stats(), flakes: call(R.fx, 'stats')?.flakes || 0,   // version 2
      home: R.state ? this._homeTan() : null,
      waiting: R.first ? R.first.filter((k) => !models.isReady(k)).length : null,      // v2 S5.5: the painting waits for these
    };
  },

  /** QA r2 I2-C1 (infra's patch): the home buildings in view (the farmhouse, the barn) still drawn as placeholders, or
   *  null when neither is in view. The boot curtain lifts on a slow link once this is 0 and the dock answers. */
  _homeTan() {
    const near = (x, z) => this._nearView(x, z);
    if (!R.objects.keysWhere(near, { all: true }).some((k) => HOME_KEY.test(k))) return null;
    return R.objects.placeholdersWhere(near, (k) => HOME_KEY.test(k));
  },

  /** R3-01: the manifest came after a failed try: everything re-syncs (keys were chosen without it); the batches ask
   *  for their placeholders on the same event (instancing.js). */
  _lateManifest() {
    if (!R || !R.state) return;
    this.setState(R.state, { me: R.me });      // the full re-sync a '*' resync takes: ground blobs and animals too
    R.shadowDirty = true;
  },
};
