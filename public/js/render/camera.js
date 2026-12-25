// Iso-style camera (GDD §8.3, visual-ux-juice §3.4, tech §10.10): FOV 30, yaw 45 + k*90 (Q/E, 400 ms
// inOutCubic), pitch easing 36..54 deg with distance 18..90 m, wheel zoom x1.12 per notch toward the cursor
// with exponential damping (12/s), pan clamped to the owned land + 6 m, focus eases 220-520 ms (v2: a damped spring).
// Positions in metres. The target, distance and turn are remembered per browser. Owned by the render-world lane.
//
//   createCamera(target?, { touch?, kind?, shown? }) -> cam     shown(): the farm is on the screen (not the sign-in form or the boot's painting)
//     cam.update(dt) -> 2 while moving, else 0     cam.resize(aspect, { w, h }?)  (CSS px of the canvas)
//     cam.rotate(dir) / cam.pan(right, forward) / cam.zoom(factor, anchor?: {x, z} metres) / cam.focus(x, z tiles)
//     cam.setBounds({ x0, z0, x1, z1 } tiles) / cam.get() -> { tx, tz, dist, yaw, pitch, k }
//     cam.setMotion('full'|'reduced'|'still'): a focus is a cut (no glide) under reduced or still motion
//   pitchFor(dist, add?) / clampTarget(t, bounds, inset?) / zoomToward(target, anchor, factor)   pure (tested)
//
// Mobile wave (render lane), touch devices only (a desktop keeps every number above):
//   framingFor({ w, h, touch, kind }) -> { defDist, minDist, maxDist, pitchAdd, touch }   pure (tested): the default
//        distance gives a finger-sized ground scale (TOUCH.scale CSS px per metre: a plot is a ~57 px diamond); a
//        portrait screen looks down up to 4 deg steeper (its tall view would otherwise run to the horizon) and may
//        zoom out to 110 m
//   cam.resize: turning the device keeps the ground scale (objects keep their size on screen); a resize that does
//        not flip the orientation (a toolbar, the keyboard) keeps the distance
//   pan bounds: the target stays far enough inside the land that the farm, not the forest, fills the view
//        (centredInset: 70 % of the visible half-width, less the margin)
//   cam.fling({ vx, vz } m/s) -> boolean   a touch pan just ended (the controller measures the target's release velocity):
//        glide on, easing out (TOUCH.friction per second), capped at TOUCH.maxSpeed, stopping at the land's edge; any pan,
//        zoom, focus, turn or cam.stop() (a finger touching down) ends the glide
// Wave 4 (owner wish H, "camera tilt"): a free orbit on top of the quarter turns
//   cam.orbit(dYaw, dPitch) radians: turn the view freely about its target and tilt it (TILT.min..TILT.max, 30-85 deg: near
//        top-down allowed); a tilted camera keeps its pitch while zooming. cam.resetOrbit(): ease back to the nearest quarter
//        turn and the distance's own pitch. Q / E (rotate) turn on from wherever the free yaw is. Yaw and tilt are remembered
//        per browser with the rest of the camera (hh.camera).
//   tiltClamp(p) pure (tested)
// Version 2 (input lane, S4: "the camera slips away from the finger"): a finger is a hand on the farm
//   cam.stop()               a finger touched the glass: the glide, a focus or a flight and the zoom's easing end where they are
//   cam.pinch(factor, anchor metres)   1:1, no easing: distance and target at once; past the closest or widest zoom it
//                            gives like rubber (softZoom). cam.release() ends it: a pinch still moving glides on for a moment
//   cam.pan(right, forward, soft = true)   a finger's pan may pull the farm past its edge, by softOver(); cam.release()
//                            springs it back (SOFT.homeMs). Mouse and key pans keep the hard edge
//   cam.release()            the last finger left the glass
//   cam.focus(x, z) eases with a damped spring whose length follows the way (FOCUS); cam.flyTo([{x, z, dist?}], { ms })
//                            flies through points in tiles the same way. Both end under a finger (stop) or any pan or zoom
//   softOver(over, room) / softZoom(raw, lo, hi) / focusMs(metres) / springEase(k)   pure (tested)
import * as THREE from 'three';
import { TILE_M, WORLD_TILES } from '../../../shared/content/config.js';
import { farm } from '../net/farm.js';

const DEG = Math.PI / 180;
export const CAM = Object.freeze({ fov: 30, minDist: 18, maxDist: 90, defDist: 55, rotateMs: 400, margin: 6, zoomRate: 12 });
// v2 (R10): a phone stands closer and lower than V1 (scale 20, portrait 4 degrees steeper: a third of its first view was
// roofs seen from above and bare soil): buildings show their faces, a crop is a third bigger, a plot is a 76 px diamond.
// The farthest zoom stays V1's (farOut).
export const TOUCH = Object.freeze({ scale: 27, tabletScale: 22, maxDist: 110, farOut: 1.75, tabletFarOut: 1.3, portraitPitch: 0, friction: 4.2,
  minSpeed: 1.2, maxSpeed: 60 });
/** The free tilt's range (radians): a little flatter than the zoomed-in default up to almost straight down. */
export const TILT = Object.freeze({ min: 30 * (Math.PI / 180), max: 85 * (Math.PI / 180), resetMs: 400 });
/** Clamp a tilt (radians) to TILT (pure). */
export function tiltClamp(p) { return Math.min(TILT.max, Math.max(TILT.min, p)); }
/** The lowest free tilt at a camera distance (pure; client lane's measurement, w4-client notes): TILT.min close up,
 *  rising to 44 deg at the farthest zoom. A far, low view runs toward the horizon and draws far more of the world (busy
 *  farm, desktop high, 90 m: 30 deg 218k triangles / 56 calls, 42 deg 193k / 53, the default 54 deg 180k / 51). */
export function tiltFloor(dist) {
  const k = Math.min(1, Math.max(0, (dist - CAM.minDist) / (CAM.maxDist - CAM.minDist)));
  return TILT.min + ((44 * Math.PI) / 180 - TILT.min) * k;
}
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The rubber: the edge follows the finger at `give`, and never further than `room` (share of the distance; of the zoom). */
export const SOFT = Object.freeze({ give: 0.35, room: 0.2, zoomRoom: 0.14, homeMs: 250, homeRate: 15, pinchKeepMs: 80, pinchGlideMs: 120,
  pinchFriction: 9, pinchMin: 0.35, pinchMax: 3.2 });
/** How far (metres) the farm gives when a finger pulls `over` metres past its edge: 0.35 of it, easing off towards `room`. Pure. */
export function softOver(over, room) {
  if (!over || !(room > 0)) return 0;
  const g = SOFT.give * Math.abs(over);
  return Math.sign(over) * (g / (1 + g / room));
}
/** The distance a pinch shows when the fingers ask for `raw`: itself inside [lo, hi], beyond them it gives a little. Pure. */
export function softZoom(raw, lo, hi) {
  if (raw >= lo && raw <= hi) return raw;
  const edge = raw < lo ? lo : hi;
  return edge * Math.exp(softOver(Math.log(raw / edge), SOFT.zoomRoom));
}
/** A focus takes 220 ms next door and 520 ms across the farm. */
export const FOCUS = Object.freeze({ minMs: 220, maxMs: 520, msPerM: 6 });
export const focusMs = (metres) => clamp(FOCUS.minMs + Math.max(0, metres) * FOCUS.msPerM, FOCUS.minMs, FOCUS.maxMs);
const SPRING_W = 6.6;
const SPRING_END = 1 - (1 + SPRING_W) * Math.exp(-SPRING_W);
/** A critically damped spring over k = 0..1 (starts and lands softly, never overshoots). Pure. */
export function springEase(k) {
  const x = clamp(k, 0, 1);
  return x >= 1 ? 1 : (1 - (1 + SPRING_W * x) * Math.exp(-SPRING_W * x)) / SPRING_END;
}

/** Pitch (radians) for a camera distance: 36 deg close up, 54 deg far out (plus `add` degrees: portrait phones). */
export function pitchFor(dist, add = 0) {
  const k = Math.min(1, Math.max(0, (dist - CAM.minDist) / (CAM.maxDist - CAM.minDist)));
  return (36 + 18 * k + add) * DEG;
}

/** How far to the side of the farmhouse's middle a first view may look (tiles). */
const OPEN_SIDE = 1.4;
/**
 * Where a phone's first view of a farm opens (tiles; R10): between the farmhouse and the corner of the field nearest to
 * it, two plots in, so the house, the first crops and what to do next are on one screen, never a floor of bare soil.
 * null without a farmhouse. Pure.
 * @param {{ x: number, z: number }} house its middle @param {Array<{ x: number, z: number }>} plots their min corners
 */
export function openingView(house, plots) {
  if (!house) return null;
  if (!plots.length) return { x: house.x, z: house.z };
  const far = (p) => Math.hypot(p.x + 0.5 - house.x, p.z + 0.5 - house.z);
  let n = plots[0];
  for (const p of plots) if (far(p) < far(n) || (far(p) === far(n) && (p.x < n.x || (p.x === n.x && p.z < n.z)))) n = p;
  // the field that corner belongs to: its middle says which way is "in"
  const near = plots.filter((p) => Math.abs(p.x - n.x) <= 8 && Math.abs(p.z - n.z) <= 8);
  const mid = near.reduce((a, p) => ({ x: a.x + (p.x + 0.5) / near.length, z: a.z + (p.z + 0.5) / near.length }), { x: 0, z: 0 });
  const d = Math.hypot(mid.x - n.x - 0.5, mid.z - n.z - 0.5);
  const k = d > 0 ? Math.min(1, 2 / d) : 0;
  const c = { x: n.x + 0.5 + (mid.x - n.x - 0.5) * k, z: n.z + 0.5 + (mid.z - n.z - 0.5) * k };
  let dx = (c.x - house.x) / 2;
  let dz = (c.z - house.z) / 2;
  // a phone is narrow: sideways (the first view looks along -x -z) the view keeps to the house, or its walls are cut off
  const side = (dx - dz) / Math.SQRT2;
  const cut = (side - clamp(side, -OPEN_SIDE, OPEN_SIDE)) / Math.SQRT2;
  dx -= cut; dz += cut;
  return { x: house.x + dx, z: house.z + dz };
}

/** A field this small is one a farmer sees whole on the first view (a new farm's sixteen plots, and a few more). */
const OPEN_WHOLE = 30;
/** Clear pixels between the field and the bars around it: beside it, and under it (an arrow bobs there). */
export const OPEN_PAD = Object.freeze({ side: 10, top: 12, bottom: 18 });
/** The four ground corners (tiles) of a small farm's field, or null (none, or a field too big for one screen). Pure. */
export function wholeField(plots) {
  if (!plots.length || plots.length > OPEN_WHOLE) return null;
  const xs = plots.map((p) => p.x);
  const zs = plots.map((p) => p.z);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs) + 1, Math.min(...zs), Math.max(...zs) + 1];
  return x1 - x0 > 12 || z1 - z0 > 12 ? null : [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x0, z: z1 }, { x: x1, z: z1 }];
}
/**
 * How far (CSS px) a box of the farm must move on the screen to stand clear of the bars, and how much farther away the
 * camera has to be for it to fit at all (1 = it fits). `box` { left, right, top, bottom } on a screen of w x h, `ins` the
 * bars at its edges. The least move that does it; { dx: 0, dy: 0, zoom: 1 } when it stands clear already. Pure.
 */
export function fitMove(box, { w, h, ins }, pad = OPEN_PAD) {
  const room = { l: ins.left + pad.side, r: w - ins.right - pad.side, t: ins.top + pad.top, b: h - ins.bottom - pad.bottom };
  const zoom = Math.max(1, (box.right - box.left) / Math.max(1, room.r - room.l), (box.bottom - box.top) / Math.max(1, room.b - room.t));
  const axis = (a, b, lo, hi) => (b - a > hi - lo ? (lo + hi) / 2 - (a + b) / 2 : a < lo ? lo - a : b > hi ? hi - b : 0);
  return { dx: axis(box.left, box.right, room.l, room.r), dy: axis(box.top, box.bottom, room.t, room.b), zoom };
}

/** A grown farm's first view (QA round 0-5): its farmhouse and `n` things of the row outside the fence, at most `far` times
 *  farther than usual. The porch may touch the lower bar and a sign the upper one, for a nearer view. */
export const OPEN_YARD = Object.freeze({ n: 2, far: 1.4, side: 10, top: -26, bottom: -12 });

/** Clamp a target (metres) to bounds (tiles) + the margin, `inset` metres further in (never past the centre). */
export function clampTarget(t, b, inset = 0) {
  const axis = (v, a0, a1) => {
    let lo = a0 * TILE_M - CAM.margin;
    let hi = a1 * TILE_M + CAM.margin;
    if (inset > 0) {
      const mid = (lo + hi) / 2;
      lo = Math.min(mid, lo + inset);
      hi = Math.max(mid, hi - inset);
    }
    return Math.min(hi, Math.max(lo, v));
  };
  return { x: axis(t.x, b.x0, b.x1), z: axis(t.z, b.z0, b.z1) };
}

/** Zooming by `factor` about a ground anchor keeps the anchor under the cursor. */
export function zoomToward(target, anchor, factor) {
  return { x: anchor.x + (target.x - anchor.x) * factor, z: anchor.z + (target.z - anchor.z) * factor };
}

/** The camera framing for a canvas of w x h CSS px (see the header). Desktop: CAM unchanged. */
export function framingFor({ w = 1366, h = 768, touch = false, kind = 'phone' } = {}) {
  if (!touch || !(w > 0) || !(h > 0)) return { defDist: CAM.defDist, minDist: CAM.minDist, maxDist: CAM.maxDist, pitchAdd: 0, touch: false };
  const scale = kind === 'tablet' ? TOUCH.tabletScale : TOUCH.scale;
  const defDist = clamp((h / 2) / (scale * Math.tan((CAM.fov / 2) * DEG)), 26, 100);
  const portrait = clamp((1 - w / h) / 0.45, 0, 1);       // 0 square or wider, 1 at 0.55:1 and taller
  return { defDist, minDist: CAM.minDist, maxDist: clamp(defDist * (kind === 'tablet' ? TOUCH.tabletFarOut : TOUCH.farOut), CAM.maxDist, TOUCH.maxDist),
    pitchAdd: TOUCH.portraitPitch * portrait, touch: true };
}

/** How far (metres) the target keeps inside the bounds so the farm fills a touch screen (see the header). */
export function centredInset(dist, aspect) {
  const half = dist * Math.tan((CAM.fov / 2) * DEG) * Math.max(0.2, aspect);
  return Math.max(0, half * 0.7 - CAM.margin);
}

/** The build a saved phone view belongs to. A view of an earlier one (no `v`) was framed for the first release's camera:
 *  every phone gets version 2's own first view once (lead decision 2), then keeps what its farmer chose. */
export const VIEW_V = 2;
function loadSaved(once) {
  try {
    const v = JSON.parse(localStorage.getItem(farm.key('hh.camera')) || 'null');
    return once && v && v.v !== VIEW_V ? null : v;
  } catch { return null; }
}

export function createCamera(target = { x: 28 * TILE_M, z: 32 * TILE_M }, { touch = false, kind = 'phone', shown = () => true } = {}) {
  const camera = new THREE.PerspectiveCamera(CAM.fov, 1, 1, 900);
  const saved = loadSaved(touch && kind === 'phone');
  const ok = (v) => Number.isFinite(v);
  const k0 = ok(saved?.k) ? saved.k : 0;
  const s = {
    tx: ok(saved?.tx) ? saved.tx : target.x, tz: ok(saved?.tz) ? saved.tz : target.z,
    dist: ok(saved?.dist) ? saved.dist : CAM.defDist, k: k0,
    yaw: ok(saved?.yaw) ? saved.yaw : Math.PI / 4 + k0 * (Math.PI / 2),
    tilt: ok(saved?.tilt) ? tiltClamp(saved.tilt) : null,   // wave 4: a free tilt (radians) or null = the distance's pitch
    tiltTween: null,                       // resetOrbit: { from, t0 } back to the distance's pitch
    goalDist: null, goalT: null,           // wheel zoom (damped)
    tween: null,                           // rotation { from, to, t0 }
    focus: null,                           // { fx, fz, tx, tz, t0, ms, d0, d1, next: [] } a focus or a flight (metres)
    glide: null,                           // touch inertia { vx, vz } metres/s
    soft: false,                           // a finger holds the farm (it may be past its edge) until release()
    home: false,                           // let go past the edge: springing back
    raw: null,                             // the distance the pinching fingers ask for (s.dist gives past the limits)
    pinch: [],                             // { t, l } log distances of the last SOFT.pinchKeepMs: the zoom's own glide
    zglide: null,                          // { v, x, z } log distance per second about an anchor, after a pinch
  };
  s.goalDist = s.dist;
  let bounds = { x0: 0, z0: 0, x1: WORLD_TILES, z1: WORLD_TILES };
  let moved = true;
  let motion = 'full';                   // view.setMotion: a focus under reduced / still motion is a cut
  let saveAt = 0;
  let frame = framingFor({ touch: false });
  let aspect = 1;
  // touch: the viewport the distance was chosen for (a saved camera remembers its own), and whether the distance
  // still has to come from the framing (a first visit on this device)
  let view = touch && ok(saved?.vh) && ok(saved?.vw) ? { w: saved.vw, h: saved.vh } : null;
  // (a camera saved before the mobile wave has no viewport: its distance was a desktop default, so re-frame it once)
  let fresh = touch && !(ok(saved?.dist) && ok(saved?.vh));
  // a first visit on this device: the farm may still choose where the view opens (openAt), until something moves it
  let unseen = touch && !ok(saved?.tx);

  const inset = () => (frame.touch ? centredInset(s.dist, aspect) : 0);
  /** Points ({ x, y = 0, z } metres) as a box on a screen of w x h CSS px. */
  function boxOf(points, { w, h }) {
    const px = points.map((p) => new THREE.Vector3(p.x, p.y ?? 0, p.z).project(camera));
    const xs = px.map((p) => ((p.x + 1) / 2) * w); const ys = px.map((p) => ((1 - p.y) / 2) * h);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }
  /** The pitch in force: the free tilt when there is one (easing back to the distance's own after a reset). */
  function pitchNow() {
    const auto = pitchFor(s.dist, frame.pitchAdd);
    if (s.tiltTween) {
      const k = Math.min(1, (performance.now() - s.tiltTween.t0) / TILT.resetMs);
      return s.tiltTween.from + (auto - s.tiltTween.from) * easeInOutCubic(k);
    }
    // the chosen tilt, raised to the zoom's floor while zoomed out (zooming back in brings the chosen one back)
    return s.tilt !== null ? Math.max(s.tilt, tiltFloor(s.dist)) : auto;
  }
  function place() {
    const p = pitchNow();
    camera.position.set(s.tx + Math.sin(s.yaw) * Math.cos(p) * s.dist, Math.sin(p) * s.dist, s.tz + Math.cos(s.yaw) * Math.cos(p) * s.dist);
    camera.lookAt(s.tx, 0, s.tz);
    camera.updateMatrixWorld();
  }
  function clamp3() {
    if (s.soft || s.home) return;                         // the rubber keeps its own measure
    const c = clampTarget({ x: s.tx, z: s.tz }, bounds, inset());
    s.tx = c.x; s.tz = c.z;
    s.dist = clamp(s.dist, frame.minDist, frame.maxDist);
    s.goalDist = clamp(s.goalDist, frame.minDist, frame.maxDist);
    if (s.goalT) { const g = clampTarget(s.goalT, bounds, inset()); s.goalT = g; }
  }
  function save() {
    saveAt = performance.now() + 400;
  }
  function flushSave() {
    const v = view ? { vw: view.w, vh: view.h } : {};
    const o = { ...(s.tilt !== null ? { tilt: s.tilt } : {}), ...(Math.abs(s.yaw - (Math.PI / 4 + s.k * (Math.PI / 2))) > 1e-4 ? { yaw: s.yaw } : {}) };
    try { localStorage.setItem(farm.key('hh.camera'), JSON.stringify({ v: VIEW_V, tx: s.tx, tz: s.tz, dist: s.dist, k: s.k, ...v, ...o })); } catch { /* private mode */ }
  }
  place();

  /** Put the target where a finger asks: past the farm's edge it follows like rubber (not under reduced motion). */
  function stretch(want) {
    const c = clampTarget(want, bounds, inset());
    const room = motion === 'full' ? SOFT.room * s.dist : 0;
    s.tx = c.x + softOver(want.x - c.x, room);
    s.tz = c.z + softOver(want.z - c.z, room);
  }
  /** End everything that moves the view by itself; true when something did. */
  function settle() {
    unseen = false;
    const was = Boolean(s.glide || s.focus || s.zglide || s.goalT || Math.abs(s.goalDist - s.dist) > 0.005 || s.home);
    s.glide = null; s.focus = null; s.zglide = null; s.goalT = null; s.goalDist = s.dist;
    // caught while springing home: the hand holds it there; release() sends it on
    if (s.home) { s.home = false; s.soft = true; }
    return was;
  }
  /** The next leg of a focus or a flight. */
  function leg(points, t) {
    const [p, ...next] = points;
    const d1 = Number.isFinite(p.dist) ? clamp(p.dist, frame.minDist, frame.maxDist) : null;
    const c = clampTarget({ x: p.x * TILE_M, z: p.z * TILE_M }, bounds, frame.touch ? centredInset(d1 ?? s.dist, aspect) : 0);
    s.focus = { fx: s.tx, fz: s.tz, tx: c.x, tz: c.z, t0: t, ms: Number.isFinite(p.ms) ? p.ms : focusMs(Math.hypot(c.x - s.tx, c.z - s.tz)),
      d0: s.dist, d1, next };
  }
  function fly(points, ms = null) {
    const list = (Array.isArray(points) ? points : [points]).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.z));
    if (!list.length) return false;
    settle();
    s.soft = false; s.home = false;
    if (motion !== 'full') {
      const end = list.at(-1);
      if (Number.isFinite(end.dist)) s.dist = s.goalDist = clamp(end.dist, frame.minDist, frame.maxDist);
      const c = clampTarget({ x: end.x * TILE_M, z: end.z * TILE_M }, bounds, inset());
      s.tx = c.x; s.tz = c.z; moved = true; save();
      return true;
    }
    leg(Number.isFinite(ms) && ms > 0 ? list.map((p) => ({ ...p, ms: ms / list.length })) : list, performance.now());
    moved = true;
    return true;
  }

  return {
    camera,
    update(dt = 1 / 60) {
      let active = false;
      const t = performance.now();
      if (s.tween) {
        const k = Math.min(1, (t - s.tween.t0) / CAM.rotateMs);
        s.yaw = s.tween.from + (s.tween.to - s.tween.from) * easeInOutCubic(k);
        if (k >= 1) { s.tween = null; save(); }
        active = true;
      }
      if (s.tiltTween) {
        if (t - s.tiltTween.t0 >= TILT.resetMs) { s.tiltTween = null; save(); }
        active = true;
      }
      if (s.focus) {
        const f = s.focus;
        const e = springEase((t - f.t0) / f.ms);
        s.tx = f.fx + (f.tx - f.fx) * e;
        s.tz = f.fz + (f.tz - f.fz) * e;
        if (f.d1 !== null) s.dist = s.goalDist = f.d0 * (f.d1 / f.d0) ** e;
        if (e >= 1) { s.focus = null; if (f.next.length) leg(f.next, t); else save(); }
        active = true;
      }
      if (s.zglide) {
        // a pinch let go while it moved: a moment more the same way, dying out, stopped by the zoom's limits
        const g = s.zglide;
        const d0 = s.dist;
        s.dist = s.goalDist = clamp(s.dist * Math.exp(g.v * dt), frame.minDist, frame.maxDist);
        const at = clampTarget(zoomToward({ x: s.tx, z: s.tz }, g, s.dist / d0), bounds, inset());
        s.tx = at.x; s.tz = at.z;
        g.v *= Math.exp(-SOFT.pinchFriction * dt);
        if (Math.abs(g.v) < 0.04 || s.dist === d0) { s.zglide = null; save(); }
        active = true;
      }
      if (s.home) {
        // let go past the edge (or past the zoom's limit): back inside in about SOFT.homeMs
        const a = 1 - Math.exp(-SOFT.homeRate * dt);
        const d = clamp(s.dist, frame.minDist, frame.maxDist);
        s.dist = Math.abs(d - s.dist) < 0.01 ? d : s.dist + (d - s.dist) * a;
        s.goalDist = s.dist;
        const c = clampTarget({ x: s.tx, z: s.tz }, bounds, inset());
        s.tx += (c.x - s.tx) * a;
        s.tz += (c.z - s.tz) * a;
        if (Math.abs(c.x - s.tx) + Math.abs(c.z - s.tz) < 0.01 && s.dist === d) { s.tx = c.x; s.tz = c.z; s.home = false; save(); }
        active = true;
      }
      if (s.glide) {
        const g = s.glide;
        const x0 = s.tx; const z0 = s.tz;
        const to = { x: s.tx + g.vx * dt, z: s.tz + g.vz * dt };
        const c = clampTarget(to, bounds, inset());
        // a glide that meets the edge of the land stops along that axis (no sliding against the wall); an axis that does
        // not glide is left alone (past the edge it is springing home)
        if (g.vx) { if (c.x !== to.x) g.vx = 0; s.tx = c.x; }
        if (g.vz) { if (c.z !== to.z) g.vz = 0; s.tz = c.z; }
        const f = Math.exp(-TOUCH.friction * dt);
        g.vx *= f; g.vz *= f;
        if (Math.hypot(g.vx, g.vz) < 0.25 || (s.tx === x0 && s.tz === z0)) { s.glide = null; save(); }
        active = true;
      }
      if (Math.abs(s.goalDist - s.dist) > 0.005 || s.goalT) {
        const a = 1 - Math.exp(-CAM.zoomRate * dt);
        s.dist += (s.goalDist - s.dist) * a;
        if (s.goalT) {
          s.tx += (s.goalT.x - s.tx) * a;
          s.tz += (s.goalT.z - s.tz) * a;
          if (Math.abs(s.goalT.x - s.tx) + Math.abs(s.goalT.z - s.tz) < 0.01) { s.tx = s.goalT.x; s.tz = s.goalT.z; s.goalT = null; }
        }
        if (Math.abs(s.goalDist - s.dist) <= 0.005) s.dist = s.goalDist;
        active = true;
      }
      // kept only once the farm is seen: the raw start saved under the sign-in form was the next visit's view (QA R-1)
      if (saveAt && t >= saveAt && shown()) { saveAt = 0; flushSave(); }
      if (active || moved) { clamp3(); place(); moved = false; return 2; }
      return 0;
    },
    /** A new canvas size: aspect, and on touch devices the CSS size (framing, and the scale kept across a turn). */
    resize(a, size = null) {
      aspect = a;
      camera.aspect = a;
      camera.updateProjectionMatrix();
      if (touch && size && size.w > 0 && size.h > 0) {
        frame = framingFor({ w: size.w, h: size.h, touch, kind });
        if (fresh) {
          s.dist = s.goalDist = frame.defDist;
          fresh = false;
        } else if (view && (view.w > view.h) !== (size.w > size.h)) {
          // the device turned: the ground keeps its size on screen (px per metre ~ height / distance)
          const k = size.h / view.h;
          s.dist *= k;
          s.goalDist *= k;
        }
        view = { w: size.w, h: size.h };
        s.glide = null;
        s.zglide = null;
        save();
      }
      moved = true;
    },
    /** Quarter-turn the view (dir = +1 / -1); after a free orbit it turns on to the next quarter from where it is. */
    rotate(dir) {
      // from where the view is heading (a turn in progress counts as done: E E turns twice), or the free yaw
      const q = ((s.tween ? s.tween.to : s.yaw) - Math.PI / 4) / (Math.PI / 2);
      const off = Math.abs(q - Math.round(q)) > 0.02;
      s.k = off ? (dir > 0 ? Math.ceil(q) : Math.floor(q)) : Math.round(q) + (dir > 0 ? 1 : -1);
      s.glide = null;
      s.zglide = null;
      s.tween = { from: s.yaw, to: Math.PI / 4 + s.k * (Math.PI / 2), t0: performance.now() };
    },
    /** Wave 4 (wish H): turn freely by dYaw and tilt by dPitch (radians); the tilt stays within TILT. */
    orbit(dYaw = 0, dPitch = 0) {
      if (!Number.isFinite(dYaw) || !Number.isFinite(dPitch)) return;
      s.tween = null; s.glide = null; s.zglide = null; s.tiltTween = null;
      s.yaw += dYaw;
      s.k = Math.round((s.yaw - Math.PI / 4) / (Math.PI / 2));
      if (dPitch) s.tilt = Math.max(tiltFloor(s.dist), tiltClamp((s.tilt !== null ? Math.max(s.tilt, tiltFloor(s.dist)) : pitchFor(s.dist, frame.pitchAdd)) + dPitch));
      moved = true; save();
    },
    /** Back to the nearest quarter turn and the distance's own pitch (eased, 400 ms). */
    resetOrbit() {
      s.glide = null;
      s.k = Math.round((s.yaw - Math.PI / 4) / (Math.PI / 2));
      s.tween = { from: s.yaw, to: Math.PI / 4 + s.k * (Math.PI / 2), t0: performance.now() };
      if (s.tilt !== null) { s.tiltTween = { from: s.tilt, t0: performance.now() }; s.tilt = null; }
      moved = true; save();
    },
    /** Pan in camera-relative metres: right, forward. `soft`: a finger holds the farm and may pull it past its edge. */
    pan(right, forward, soft = false) {
      const fx = -Math.sin(s.yaw);
      const fz = -Math.cos(s.yaw);
      const dx = fx * forward + -fz * right;
      const dz = fz * forward + fx * right;
      s.focus = null;
      s.glide = null;
      s.home = false;
      unseen = false;
      if (soft && frame.touch) {
        // the finger asks for a place, not for a step: past the edge the farm comes along at SOFT.give of the way
        const want = { x: s.tx + dx, z: s.tz + dz };
        s.soft = true; s.goalT = null; moved = true; save();
        stretch(want);
        return;
      }
      s.soft = false;
      s.tx += dx;
      s.tz += dz;
      if (s.goalT) { s.goalT.x += dx; s.goalT.z += dz; }
      clamp3(); moved = true; save();
    },
    /** A touch pan ended: glide on at its release velocity (m/s; false when too slow to glide). */
    fling(vel) {
      if (!vel || !Number.isFinite(vel.vx) || !Number.isFinite(vel.vz)) return false;
      const sp = Math.hypot(vel.vx, vel.vz);
      if (sp < TOUCH.minSpeed) return false;
      const k = sp > TOUCH.maxSpeed ? TOUCH.maxSpeed / sp : 1;
      s.glide = { vx: vel.vx * k, vz: vel.vz * k };
      // let go past the edge: that way is the spring's, never the glide's
      const c = clampTarget({ x: s.tx, z: s.tz }, bounds, inset());
      if (Math.abs(c.x - s.tx) > 0.01) s.glide.vx = 0;
      if (Math.abs(c.z - s.tz) > 0.01) s.glide.vz = 0;
      s.focus = null;
      moved = true;
      return true;
    },
    /** A finger came down: whatever moves the view (a glide, a focus, a flight, the zoom's easing) stops where it is. On the
     *  sign-in form or the boot's painting it is no hand on the farm: the farm still chooses its first view (QA R-1). */
    stop() {
      const open = unseen && !shown();
      if (settle()) save();
      unseen = open;
    },
    /** Fingers spread or close: 1:1, the ground at `anchor` (metres) keeps its place; the limits give like rubber. */
    pinch(factor, anchor = null) {
      if (!(factor > 0) || !Number.isFinite(factor)) return;
      unseen = false;
      s.focus = null; s.glide = null; s.zglide = null; s.home = false; s.goalT = null;
      if (s.raw === null) s.raw = s.dist;
      s.raw *= factor;
      const before = s.dist;
      s.dist = s.goalDist = motion === 'full' ? softZoom(s.raw, frame.minDist, frame.maxDist) : clamp(s.raw, frame.minDist, frame.maxDist);
      if (anchor) stretch(zoomToward({ x: s.tx, z: s.tz }, anchor, s.dist / before));
      s.soft = true;
      const t = performance.now();
      s.pinch.push({ t, l: Math.log(s.dist), x: anchor?.x ?? s.tx, z: anchor?.z ?? s.tz });
      while (s.pinch.length > 2 && t - s.pinch[0].t > SOFT.pinchKeepMs) s.pinch.shift();
      moved = true; save();
    },
    /** The last finger left the glass: spring back inside the farm, or let a moving pinch run out. */
    release() {
      const p = s.pinch;
      s.pinch = []; s.raw = null;
      if (!s.soft) return;
      s.soft = false;
      const c = clampTarget({ x: s.tx, z: s.tz }, bounds, inset());
      const out = Math.abs(c.x - s.tx) + Math.abs(c.z - s.tz) > 0.01 || s.dist < frame.minDist || s.dist > frame.maxDist;
      s.home = out;
      const a = p[0]; const b = p.at(-1);
      if (!out && motion === 'full' && a && b && b.t - a.t > 12 && performance.now() - b.t < SOFT.pinchGlideMs) {
        const v = clamp((b.l - a.l) / ((b.t - a.t) / 1000), -SOFT.pinchMax, SOFT.pinchMax);
        if (Math.abs(v) >= SOFT.pinchMin) s.zglide = { v, x: b.x, z: b.z };
      }
      moved = true; save();
    },
    /** Zoom by a factor (wheel: 1.12 per notch); `anchor` (metres) stays under the cursor. */
    zoom(factor, anchor = null) {
      const before = s.goalDist;
      s.goalDist = clamp(s.goalDist * factor, frame.minDist, frame.maxDist);
      const real = s.goalDist / before;
      s.glide = null;
      s.zglide = null;
      s.soft = false; s.home = false; s.raw = null;
      if (anchor && Math.abs(real - 1) > 1e-4) {
        const from = s.goalT || { x: s.tx, z: s.tz };
        s.goalT = clampTarget(zoomToward(from, anchor, real), bounds, inset());
        s.focus = null;                      // a zoom toward the cursor takes over from a running focus
      }
      moved = true; save();
    },
    /** Where a phone's very first view of this farm opens (tiles): a cut, and only while nobody moved the view yet (R10).
     *  `away` > 1: that much farther from the ground (a field that would not fit between the bars). */
    openAt(x, z, away = 1) {
      if (!unseen || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      if (away > 1) s.dist = s.goalDist = clamp(s.dist * away, frame.minDist, frame.maxDist);
      const c = clampTarget({ x: x * TILE_M, z: z * TILE_M }, bounds, inset());
      s.tx = c.x; s.tz = c.z; moved = true; save();
      place();                               // openOn measures the view it opened
      return true;
    },
    /** These points ({ x, y = 0, z } metres) stand between the bars of `screen` { w, h, ins } in the first view: the least move,
     *  and a step back (at most `far` times) when they do not fit. The later rounds take up what a perspective view missed. */
    openOn(points, screen, pad = OPEN_PAD, far = Infinity) {
      if (!unseen) return;
      s.dist = s.goalDist = frame.defDist; place();            // asked again when the bars are known: from the start, not from there
      const ground = (x, y) => { const p = new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position); return p.multiplyScalar(-camera.position.y / p.y); };
      for (let i = 0; i < 4; i++) {
        const m = fitMove(boxOf(points, screen), screen, pad);
        const zoom = Math.min(m.zoom, (far * frame.defDist) / s.dist);
        if (zoom < 1.001 && Math.abs(m.dx) < 1 && Math.abs(m.dy) < 1) return;
        const d = ground((-m.dx / screen.w) * 2, (m.dy / screen.h) * 2).sub(ground(0, 0));
        if (!this.openAt((s.tx + d.x) / TILE_M, (s.tz + d.z) / TILE_M, zoom)) return;
      }
    },
    boxOf,
    /** Ease to a point given in tiles (a cut under reduced or still motion: QA r1 R-06). */
    focus(x, z) { fly([{ x, z }]); },
    /** Fly through points in tiles, each with its own distance if it names one (`ms`: the whole way; none = by its length). */
    flyTo(points, { ms = null } = {}) { return fly(points, ms); },
    /** (v2, moments) A flight on its caller's own clock ("Bring it all in"): look at tile (x, z) from `dist` now. No easing here. */
    ride(x, z, dist = s.dist) {
      if (motion !== 'full' || !Number.isFinite(x) || !Number.isFinite(z)) return false;
      settle();
      s.dist = s.goalDist = clamp(dist, frame.minDist, frame.maxDist);
      const c = clampTarget({ x: x * TILE_M, z: z * TILE_M }, bounds, inset());
      s.tx = c.x; s.tz = c.z;
      moved = true;
      return true;
    },
    /** The player's motion setting ('full' | 'reduced' | 'still'): the camera's own glides follow it. */
    setMotion(mode) { motion = mode === 'reduced' || mode === 'still' ? mode : 'full'; },
    setBounds(b) { bounds = b; clamp3(); moved = true; },
    get: () => ({ tx: s.tx, tz: s.tz, dist: s.dist, yaw: s.yaw, pitch: pitchNow(), k: s.k, tilt: s.tilt, tilted: s.tilt !== null }),
    /** The framing in force (tests, dev tools). */
    get framing() { return { ...frame, gliding: Boolean(s.glide), held: s.soft, moving: Boolean(s.glide || s.focus || s.zglide || s.home || s.goalT) }; },
  };
}
