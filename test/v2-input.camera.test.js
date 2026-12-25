// The camera under a finger (v2, S4 and glitch 11): it stops when touched, a pinch is 1:1, the farm's edge and the
// zoom's limits give like rubber and spring home, a focus is a short damped spring, two quick taps on a plot are deeds.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createCamera, softOver, softZoom, focusMs, springEase, clampTarget, SOFT, FOCUS, framingFor, openingView, wholeField, fitMove,
  OPEN_PAD, OPEN_YARD, VIEW_V } from '../public/js/render/camera.js';
import { controllerRig, target, plotsSorted, PX } from './helpers/ui-shell.js';

const realNow = performance.now.bind(performance);
let clock = 0;
beforeEach(() => { clock = 1000; performance.now = () => clock; globalThis.window = target(); });
test.after(() => { performance.now = realNow; });
/** Run the camera for `ms` at 60 frames a second. */
const run = (cam, ms) => { for (let t = 0; t < ms; t += 1000 / 60) { clock += 1000 / 60; cam.update(1 / 60); } };
const LAND = { x0: 10, z0: 10, x1: 60, z1: 60 };
function phone(at = { x: 70, z: 70 }) {
  const cam = createCamera(at, { touch: true, kind: 'phone' });
  cam.resize(390 / 844, { w: 390, h: 844 });
  cam.setBounds(LAND);
  cam.update(0);
  return cam;
}

test('pure: the rubber gives a third and never more than its room; the zoom gives past its limits', () => {
  assert.equal(softOver(0, 10), 0);
  assert.ok(Math.abs(softOver(1, 10) - 0.35) < 0.02, 'the first metre: about 0.35');
  assert.ok(softOver(1000, 10) < 10 && softOver(20, 10) > softOver(10, 10));
  assert.equal(softOver(-4, 10), -softOver(4, 10));
  assert.equal(softZoom(50, 18, 90), 50);
  assert.ok(softZoom(180, 18, 90) > 90 && softZoom(180, 18, 90) < 90 * Math.exp(SOFT.zoomRoom));
  assert.ok(softZoom(9, 18, 90) < 18 && softZoom(9, 18, 90) > 18 * Math.exp(-SOFT.zoomRoom));
  assert.equal(focusMs(0), FOCUS.minMs);
  assert.equal(focusMs(500), FOCUS.maxMs);
  assert.equal(springEase(0), 0);
  assert.equal(springEase(1), 1);
  for (let k = 0.05; k < 1; k += 0.05) assert.ok(springEase(k) > springEase(k - 0.05) && springEase(k) < 1, 'it never overshoots');
});

test('a finger stops everything that moves the view: a glide, a focus, a flight, the zoom', () => {
  const cam = phone();
  const still = (what) => {
    cam.stop();
    const a = cam.get();
    run(cam, 600);
    const b = cam.get();
    assert.ok(Math.hypot(a.tx - b.tx, a.tz - b.tz) < 1e-6 && Math.abs(a.dist - b.dist) < 1e-6, `${what}: the farm stays under the finger`);
  };
  cam.fling({ vx: 20, vz: 5 }); run(cam, 60); still('a flick');
  cam.focus(50, 20); run(cam, 80); still('"show me"');
  cam.flyTo([{ x: 20, z: 20, dist: 40 }, { x: 45, z: 45 }], { ms: 800 }); run(cam, 200); still('a flight');
  cam.zoom(0.7, { x: 60, z: 60 }); run(cam, 30); still('the wheel\'s zoom');
});

test('a focus takes 220 to 520 ms by its length and lands on the spot', () => {
  const cam = phone({ x: 70, z: 70 });
  const time = (x, z) => { cam.focus(x, z); let ms = 0; while (cam.framing.moving && ms < 2000) { run(cam, 16); ms += 16.7; } return ms; };
  const near = time(36, 36);
  const c = cam.get();
  assert.ok(Math.hypot(c.tx - 72, c.tz - 72) < 0.01);
  const far = time(20, 50);
  assert.ok(near >= 200 && near < 300, `next door ${near.toFixed(0)} ms`);
  assert.ok(far > near && far <= 560, `across the farm ${far.toFixed(0)} ms`);
});

test('a flight passes its points in order, with their distances, in the time asked', () => {
  const cam = phone();
  assert.equal(cam.flyTo([{ x: 25, z: 25, dist: 40 }, { x: 45, z: 40, dist: 60 }], { ms: 1000 }), true);
  run(cam, 505);
  let c = cam.get();
  assert.ok(Math.hypot(c.tx - 50, c.tz - 50) < 1.5 && Math.abs(c.dist - 40) < 1, `the first point ${c.tx.toFixed(1)},${c.tz.toFixed(1)}`);
  run(cam, 550);
  c = cam.get();
  assert.ok(Math.hypot(c.tx - 90, c.tz - 80) < 0.05 && Math.abs(c.dist - 60) < 0.05);
  assert.equal(cam.framing.moving, false);
  assert.equal(cam.flyTo([]), false);
  const calm = phone();
  calm.setMotion('reduced');
  calm.flyTo([{ x: 25, z: 25 }, { x: 45, z: 40 }]);
  calm.update(1 / 60);
  assert.ok(Math.abs(calm.get().tx - 90) < 1e-6, 'reduced motion: a cut to the last point');
});

test('a pinch is 1:1: the distance is there in the same frame, nothing eases after the lift, a moving one runs out softly', () => {
  const cam = phone();
  const d0 = cam.get().dist;
  cam.pinch(0.8, { x: 72, z: 70 });
  cam.update(1 / 60);
  assert.ok(Math.abs(cam.get().dist - d0 * 0.8) < 1e-9);
  clock += 200;                                            // the fingers rest, then lift
  cam.release();
  run(cam, 600);
  assert.ok(Math.abs(cam.get().dist - d0 * 0.8) < 1e-9, 'it stays exactly where the fingers left it');
  // still closing at the lift: a moment more the same way, never back
  for (let i = 0; i < 6; i++) { cam.pinch(1.03, { x: 72, z: 70 }); clock += 16; cam.update(1 / 60); }
  const at = cam.get().dist;
  cam.release();
  let last = at;
  for (let i = 0; i < 40; i++) { run(cam, 16); assert.ok(cam.get().dist >= last - 1e-9, 'never springs back'); last = cam.get().dist; }
  assert.ok(last > at && last < at * 1.35, `glided ${at.toFixed(1)} -> ${last.toFixed(1)}`);
});

test('past the widest zoom the farm gives a little and springs home', () => {
  const cam = phone();
  const { maxDist } = framingFor({ w: 390, h: 844, touch: true });
  for (let i = 0; i < 20; i++) cam.pinch(1.1, { x: 70, z: 70 });
  cam.update(1 / 60);
  assert.ok(cam.get().dist > maxDist * 1.02 && cam.get().dist < maxDist * 1.2);
  // the fingers come back: what they undo counts from what they asked for
  cam.stop();
  cam.release();
  run(cam, SOFT.homeMs + 150);
  assert.ok(Math.abs(cam.get().dist - maxDist) < 0.2, `home ${cam.get().dist}`);
});

test('the land\'s edge gives under a finger and springs home in a quarter of a second; mouse and keys keep the hard edge', () => {
  const cam = phone();
  const edge = (c) => clampTarget({ x: c.tx, z: c.tz }, LAND, 0);
  // a finger drags the farm far past its corner (the target is where the finger asks for, step by step)
  for (let i = 0; i < 30; i++) { cam.pan(0, 6, true); cam.update(1 / 60); }
  let c = cam.get();
  const inside = () => { const k = phone(); k.pan(0, 1e4); k.update(0); return k.get(); };
  const hard = inside();
  const out = Math.hypot(c.tx - hard.tx, c.tz - hard.tz);
  assert.ok(out > 0.5 && out < 0.45 * c.dist, `it gave ${out.toFixed(2)} m`);
  assert.ok(edge(c));
  run(cam, 500);
  assert.ok(Math.hypot(cam.get().tx - c.tx, cam.get().tz - c.tz) < 1e-6, 'it stays put while the finger holds it');
  cam.release();
  run(cam, SOFT.homeMs);
  c = cam.get();
  assert.ok(Math.hypot(c.tx - hard.tx, c.tz - hard.tz) < 0.1 * out, 'home in 250 ms');
  run(cam, 400);
  assert.equal(cam.framing.moving, false);
  // caught on the way home: it stops under the finger, and goes on home after it
  for (let i = 0; i < 30; i++) cam.pan(0, 6, true);
  cam.release(); run(cam, 34); cam.stop();
  const held = cam.get(); run(cam, 300);
  assert.ok(Math.hypot(cam.get().tx - held.tx, cam.get().tz - held.tz) < 1e-6);
  cam.release(); run(cam, 700);
  assert.ok(Math.hypot(cam.get().tx - hard.tx, cam.get().tz - hard.tz) < 0.02);
  const desk = createCamera({ x: 70, z: 70 });
  desk.setBounds(LAND);
  desk.pan(0, 1e4);
  const d = desk.get();
  const cl = clampTarget({ x: d.tx, z: d.tz }, LAND, 0);
  assert.deepEqual([d.tx, d.tz], [cl.x, cl.z]);
  desk.pan(0, 1e4, true);
  assert.deepEqual([desk.get().tx, desk.get().tz], [cl.x, cl.z], 'a mouse never feels rubber');
});

test('reduced motion: no rubber, no spring, no zoom glide', () => {
  const cam = phone();
  cam.setMotion('reduced');
  for (let i = 0; i < 10; i++) { cam.pinch(1.2, { x: 70, z: 70 }); clock += 10; }
  const { maxDist } = framingFor({ w: 390, h: 844, touch: true });
  assert.equal(cam.get().dist, maxDist);
  cam.release();
  run(cam, 300);
  assert.equal(cam.get().dist, maxDist);
});

test('R10: a phone\'s first view opens between the farmhouse and the near corner of the field; nothing moves a view twice', () => {
  // a fresh farm: the house (17,25) 4 x 4, the starter field (24..27, 30..33)
  const plots = [];
  for (let z = 30; z < 34; z++) for (let x = 24; x < 28; x++) plots.push({ x, z });
  const p = openingView({ x: 19, z: 27 }, plots);
  assert.ok(p.x > 21 && p.x < 24 && p.z > 28.5 && p.z < 31, JSON.stringify(p));
  assert.deepEqual(openingView({ x: 19, z: 27 }, [...plots].reverse()), p, 'whatever the order');
  assert.deepEqual(openingView({ x: 19, z: 27 }, []), { x: 19, z: 27 });
  assert.equal(openingView(null, plots), null);
  const cam = createCamera(undefined, { touch: true, kind: 'phone' });
  cam.resize(390 / 844, { w: 390, h: 844 });
  cam.setBounds({ x0: 10, z0: 10, x1: 60, z1: 60 });
  assert.equal(cam.openAt(22, 30), true);
  assert.deepEqual([cam.get().tx, cam.get().tz], [44, 60]);
  cam.stop();                                              // a finger came down
  assert.equal(cam.openAt(40, 40), false, 'from now on the view is the player\'s');
  assert.equal(createCamera().openAt(22, 30), false, 'a desktop keeps its view');
});

// ---- the controller: glitch 11 ------------------------------------------------------------------------------------
const f = (x, y, id, extra = {}) => ({ pointerType: 'touch', pointerId: id, button: 0, clientX: x, clientY: y, timeStamp: clock, ...extra });

/** The rig with a camera that records what the controller asks of it. */
async function rig() {
  const r = await controllerRig();
  const log = { pan: [], pinch: [], stop: 0, release: 0, focus: [], fling: [] };
  const cam = { tx: 0, tz: 0, dist: 55, yaw: Math.PI / 4 };
  r.w.view.camera = { get: () => ({ ...cam }), pan: (a, b, soft) => log.pan.push([a, b, soft]), zoom() {}, rotate() {},
    pinch: (k) => log.pinch.push(k), stop: () => { log.stop += 1; }, release: () => { log.release += 1; }, fling: (x, z) => log.fling.push([x, z]) };
  r.w.view.focus = (x, z) => log.focus.push([x, z]);
  const cv = r.w.canvas;
  return { ...r, log, cv, frame: () => r.w.frame(), down: (x, y, id = 1) => cv.dispatch('pointerdown', f(x, y, id)), move: (x, y, id = 1) => cv.dispatch('pointermove', f(x, y, id)),
    up: (x, y, id = 1) => cv.dispatch('pointerup', f(x, y, id)) };
}

test('after a pinch the finger still down goes on panning, and its lift is never a tap', async () => {
  const { store, c, log, down, move, up } = await rig();
  c.setTool('seed_bag', { crop: 'wheat' });
  const plot = store.state.farm.objects[plotsSorted(store.state)[0]];
  const [x, y] = [(plot.x + 0.5) * PX, (plot.z + 0.5) * PX];
  down(x, y, 1);
  assert.equal(log.stop, 1, 'a finger down stops the camera first');
  down(x + 200, y + 200, 2);
  move(x + 240, y + 240, 2);
  move(x + 260, y + 260, 2);
  assert.ok(log.pinch.length >= 1 && log.pinch.every((k) => k < 1));
  up(x + 260, y + 260, 2);
  assert.equal(log.release, 0, 'one finger still holds the farm');
  log.pan.length = 0;
  clock += 20; move(x + 30, y, 1);
  clock += 20; move(x + 60, y, 1);
  assert.ok(log.pan.length >= 1, 'the farm follows the finger that stayed');
  assert.ok(log.pan.every((p) => p[2] === true), 'as a finger\'s pan');
  up(x, y, 1);
  assert.equal(log.release, 1);
  assert.equal(plot.crop, null, 'nothing planted by the lift');
});

test('the first pixels of a pinch are not lost: the zoom ends where the fingers ended', async () => {
  const { log, down, move, up } = await rig();
  down(300, 300, 1); down(400, 300, 2);
  for (let i = 1; i <= 30; i++) { move(300 - i * 3, 300, 1); move(400 + i * 3, 300, 2); }
  up(210, 300, 1); up(490, 300, 2);
  const total = log.pinch.reduce((a, b) => a * b, 1);
  assert.ok(Math.abs(total - 100 / 280) < 0.01, `asked ${(100 / 280).toFixed(3)}, got ${total.toFixed(3)}`);
});

test('a pinch on a slow phone (its moves merged into one or two) still ends where the fingers ended', async () => {
  for (const steps of [1, 2, 3]) {
    const { log, down, move, up } = await rig();
    down(300, 300, 1); down(400, 300, 2);
    for (let i = 1; i <= steps; i++) { move(300 - (i * 90) / steps, 300, 1); move(400 + (i * 90) / steps, 300, 2); }
    up(210, 300, 1); up(490, 300, 2);
    const total = log.pinch.reduce((a, b) => a * b, 1);
    assert.ok(Math.abs(total - 100 / 280) < 0.01, `${steps} moves: asked ${(100 / 280).toFixed(3)}, got ${total.toFixed(3)}`);
  }
});

test('fingers that rest right after a pinch began: the frames pay what it owes, the lift adds nothing', async () => {
  const { log, down, move, up, frame } = await rig();
  down(300, 300, 1); down(400, 300, 2);
  move(260, 300, 1); move(440, 300, 2);
  for (let i = 0; i < 20; i++) { clock += 16; frame(); }
  const total = () => log.pinch.reduce((a, b) => a * b, 1);
  assert.ok(Math.abs(total() - 100 / 180) < 0.01, `asked ${(100 / 180).toFixed(3)}, got ${total().toFixed(3)}`);
  const n = log.pinch.length;
  for (let i = 0; i < 5; i++) { clock += 16; frame(); }
  up(260, 300, 1); up(440, 300, 2);
  assert.equal(log.pinch.length, n, 'nothing more at rest or at the lift');
});

test('two quick taps on one plot are two deeds, not a recentring; on the ground they still focus', async () => {
  const { store, c, log, down, up } = await rig();
  c.setTool('seed_bag', { crop: 'wheat' });
  const plot = store.state.farm.objects[plotsSorted(store.state)[0]];
  const tap = (x, y) => { down(x, y); up(x, y); clock += 120; };
  tap((plot.x + 0.5) * PX, (plot.z + 0.5) * PX);
  tap((plot.x + 0.5) * PX, (plot.z + 0.5) * PX);
  assert.deepEqual(log.focus, []);
  clock += 1000;
  let g = null;
  for (let z = 2; z < 60 && !g; z++) for (let x = 2; x < 60 && !g; x++) {
    if (!Object.values(store.state.farm.objects).some((o) => Number.isFinite(o.x) && x >= o.x - 1 && x <= o.x + 4 && z >= o.z - 1 && z <= o.z + 4)) g = { x, z };
  }
  tap((g.x + 0.5) * PX, (g.z + 0.5) * PX);
  tap((g.x + 0.5) * PX, (g.z + 0.5) * PX);
  assert.equal(log.focus.length, 1);
});

// ---- lane first: the whole starter field between the bars, and version 2's own first view once ------------------------
test('a new farm\'s field is one whole box; a field on a second piece of land, or a big one, is not', () => {
  const sq = (x0, z0, n) => Array.from({ length: n * n }, (_, i) => ({ x: x0 + (i % n), z: z0 + Math.floor(i / n) }));
  assert.deepEqual(wholeField(sq(24, 30, 4)), [{ x: 24, z: 30 }, { x: 28, z: 30 }, { x: 24, z: 34 }, { x: 28, z: 34 }]);
  assert.equal(wholeField([]), null);
  assert.equal(wholeField(sq(24, 30, 6)), null, '36 plots');
  assert.equal(wholeField([...sq(24, 30, 2), ...sq(44, 30, 2)]), null, 'two fields 20 tiles apart');
});

test('the least move that stands the field clear of the bars, and a step back when it does not fit', () => {
  const at = { w: 390, h: 844, ins: { top: 100, right: 60, bottom: 160, left: 0 } };
  const free = { l: OPEN_PAD.side, r: 390 - 60 - OPEN_PAD.side, t: 100 + OPEN_PAD.top, b: 844 - 160 - OPEN_PAD.bottom };
  assert.deepEqual(fitMove({ left: 40, right: 300, top: 300, bottom: 600 }, at), { dx: 0, dy: 0, zoom: 1 }, 'clear already');
  assert.deepEqual(fitMove({ left: 40, right: 300, top: 420, bottom: 720 }, at), { dx: 0, dy: free.b - 720, zoom: 1 }, 'under the card: up');
  assert.deepEqual(fitMove({ left: 80, right: 380, top: 300, bottom: 600 }, at), { dx: free.r - 380, dy: 0, zoom: 1 }, 'under the turn button: left');
  const wide = fitMove({ left: 0, right: 640, top: 300, bottom: 600 }, at);
  assert.ok(Math.abs(wide.zoom - 640 / (free.r - free.l)) < 1e-9);
  assert.equal(wide.dx, (free.l + free.r) / 2 - 320, 'in the middle of the room there is');
});

test('lead decision 2: a phone\'s view saved before version 2 is dropped once; the one saved after it is kept', () => {
  const box = new Map();
  const was = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => (box.has(k) ? box.get(k) : null), setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) };
  try {
    const old = { tx: 90, tz: 91, dist: 80, k: 1, vw: 390, vh: 844 };
    box.set('hh.camera', JSON.stringify(old));
    const boot = (kind) => {
      const cam = createCamera(undefined, { touch: true, kind });
      cam.resize(390 / 844, { w: 390, h: 844 });
      cam.setBounds({ x0: 10, z0: 10, x1: 80, z1: 80 });
      return cam;
    };
    const tablet = boot('tablet');
    assert.equal(tablet.get().dist, 80, 'a tablet keeps its view');
    const first = boot('phone');
    assert.equal(first.get().dist, framingFor({ w: 390, h: 844, touch: true }).defDist, 'the closer distance');
    assert.equal(first.openAt(22, 30), true, 'and the farm chooses where it opens');
    clock += 500; first.update(0.016);
    const kept = JSON.parse(box.get('hh.camera'));
    assert.equal(kept.v, VIEW_V);
    first.stop(); first.pan(6, 4);
    clock += 500; first.update(0.016);
    const again = boot('phone');
    assert.deepEqual([again.get().tx, again.get().tz, again.get().dist], [first.get().tx, first.get().tz, first.get().dist]);
    assert.equal(again.openAt(22, 30), false, 'only once');
  } finally { globalThis.localStorage = was; }
});

test('R-1: a finger on the sign-in form or the loading picture is no finger on the farm, and nothing is kept of a view nobody saw', () => {
  const box = new Map();
  const was = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => (box.has(k) ? box.get(k) : null), setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) };
  try {
    let shown = false;
    const boot = () => {
      const cam = createCamera(undefined, { touch: true, kind: 'phone', shown: () => shown });
      cam.resize(390 / 844, { w: 390, h: 844 });
      return cam;
    };
    // the form stands for a while, is touched, and the page is left before Play
    const left = boot();
    left.stop();
    clock += 5000; left.update(0.016);
    assert.equal(box.has('hh.camera'), false, 'the start in the middle of nowhere is not this farmer\'s view');
    // in at last: a finger on Play, two on the loading picture, before and after the farm chose its view
    const cam = boot();
    cam.stop();
    cam.setBounds({ x0: 10, z0: 10, x1: 80, z1: 80 });
    assert.equal(cam.openAt(22, 30), true, 'the farm chooses');
    cam.stop();
    clock += 500; cam.update(0.016);
    assert.equal(box.has('hh.camera'), false, 'the bars are still being measured: kept once it is seen');
    assert.equal(cam.openAt(23, 31), true, 'and chooses again as the bars come');
    shown = true; clock += 500;
    cam.update(0.016);
    assert.equal(JSON.parse(box.get('hh.camera')).tx, 46, 'the view that was opened is kept');
    cam.stop();
    assert.equal(cam.openAt(40, 40), false, 'the first finger on the farm: from now on the view is the player\'s');
    cam.pan(6, 4); clock += 500; cam.update(0.016);
    const again = boot();
    assert.deepEqual([again.get().tx, again.get().tz], [cam.get().tx, cam.get().tz], 'and stays it');
  } finally { globalThis.localStorage = was; }
});

test('a grown farm\'s first view: the farmhouse and the row outside its fence both stand between the bars (QA 0-5)', () => {
  // the owners' farm: the house (22,39) 4 x 4, its row at x 14.3 behind the west fence (yard-layout.js)
  const box = (x, z, hx, hz, top) => [-hx, hx].flatMap((a) => [0, top].flatMap((y) => [-hz, hz].map((b) => ({ x: x * 2 + a, y, z: z * 2 + b }))));
  const house = box(24, 41, 3.3, 3.3, 6.6);
  const wagon = box(14.3, 29.75, 1.15, 2.5, 2.8 + 1.3);
  for (const [w, h, ins] of [[390, 844, { top: 149, right: 68, bottom: 92, left: 0 }], [360, 640, { top: 102, right: 68, bottom: 68, left: 0 }]]) {
    const cam = createCamera(undefined, { touch: true, kind: 'phone' });
    cam.resize(w / h, { w, h });
    cam.setBounds({ x0: 8, z0: 16, x1: 48, z1: 56 });
    const usual = cam.get().dist;
    cam.openAt(23.1, 38.2);
    const screen = { w, h, ins };
    assert.ok(cam.boxOf(wagon, screen).bottom < ins.top + 30, 'the plain view: the wagon is behind the bar');
    const open = () => { cam.openOn([...house, ...wagon], screen, OPEN_YARD, OPEN_YARD.far); return cam.get(); };
    const a = open();
    const H = cam.boxOf(house, screen); const W = cam.boxOf(wagon, screen);
    assert.ok(H.left >= 0 && H.right <= w && (h - ins.bottom - H.top) / (H.bottom - H.top) > 0.75, `the house is free: ${JSON.stringify(H)}`);
    assert.ok((W.bottom - ins.top) / (W.bottom - W.top) > 0.4, `the wagon shows: ${JSON.stringify(W)}`);
    assert.ok(a.dist <= usual * OPEN_YARD.far + 1e-6 && a.dist > usual, `${a.dist} from ${usual}`);
    cam.openAt(23.1, 38.2);
    const b = open();                                       // the bars are measured a moment later: asked again
    assert.ok(Math.abs(b.dist - a.dist) < 0.5 && Math.hypot(b.tx - a.tx, b.tz - a.tz) < 0.5, 'the same view, not one step further back');
    cam.stop();
    open();
    assert.deepEqual([cam.get().dist, cam.get().tx], [b.dist, b.tx], 'never under a finger');
  }
});

test('a grown farm\'s first view shows the farmer by the porch too, its feet at most behind the lower bar (L1-19)', () => {
  const box = (x, z, hx, hz, top) => [-hx, hx].flatMap((a) => [0, top].flatMap((y) => [-hz, hz].map((b) => ({ x: x * 2 + a, y, z: z * 2 + b }))));
  const house = box(24, 41, 3.3, 3.3, 6.6);
  const wagon = box(14.3, 29.75, 1.15, 2.5, 2.8 + 1.3);
  const screen = { w: 390, h: 844, ins: { top: 149, right: 68, bottom: 92, left: 0 } };
  // the middle farm's house stands unturned, its porch at (24.5, 44.5); the owners' is turned, its porch at (27.5, 39.5)
  for (const [x, z] of [[24.5, 44.5], [27.5, 39.5]]) {
    const cam = createCamera(undefined, { touch: true, kind: 'phone' });
    cam.resize(390 / 844, { w: 390, h: 844 }); cam.setBounds({ x0: 8, z0: 16, x1: 48, z1: 56 });
    cam.openAt(23.1, 38.2);
    const me = box(x, z, 0.6, 0.6, 2.6);
    cam.openOn([...house, ...wagon, ...me], screen, OPEN_YARD, OPEN_YARD.far);
    const M = cam.boxOf(me, screen);
    assert.ok(M.left >= 0 && M.right <= 390 && (844 - 92 - M.top) / (M.bottom - M.top) > 0.6, `${x}, ${z}: ${JSON.stringify(M)}`);
  }
});
