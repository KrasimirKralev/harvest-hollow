// The Hand's sweep (v2, scope decision 14): a drag that starts on a ripe plot harvests, plants again and plants the empty
// plots it crosses, with a finger and with the mouse; a tap still only harvests; the view follows a stroke that reaches
// the edge of the free screen; and what the seed strip will need from the controller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controllerRig, plotsSorted, PX } from './helpers/ui-shell.js';
import { cropOf, xpForLevel } from '../shared/content/index.js';
import { strokeChip } from '../public/js/ui/toolbar.js';
import * as EN from '../public/js/i18n/en/v2-input.js';
import * as BG from '../public/js/i18n/bg/v2-input.js';

const at = (o) => ({ x: (o.x + 0.5) * PX, y: (o.z + 0.5) * PX });
/** The rig with one row of plots: `kinds` per plot, 'ripe' | 'empty' | 'growing' (wheat). */
async function row(kinds) {
  const r = await controllerRig();
  const { store, h } = r;
  const objs = () => store.state.farm.objects;
  const all = plotsSorted(store.state);
  const z = objs()[all[0]].z;
  const ids = all.filter((id) => objs()[id].z === z).slice(0, kinds.length);
  assert.equal(ids.length, kinds.length, 'a row long enough');
  const want = (k) => ids.filter((_, i) => kinds[i] === k);
  if (want('ripe').length) { store.act('plant', { ids: want('ripe'), crop: 'wheat' }); h.flush(); h.clock.advance(cropOf('wheat').growMs + 1000); }
  if (want('growing').length) store.act('plant', { ids: want('growing'), crop: 'wheat' });
  h.flush();
  const acts = [];
  const send = store.act.bind(store);
  store.act = (type, args, o) => { const res = send(type, args, o); if (res.ok) acts.push([type, args]); return res; };
  const strokes = [];
  r.c.on('stroke', (s) => strokes.push({ ...s }));
  const touch = (type, p, id = 5) => r.w.canvas.dispatch(type, { pointerType: 'touch', pointerId: id, button: 0, clientX: p.x, clientY: p.y, timeStamp: performance.now() });
  const crop = (id) => objs()[id].crop;
  return { ...r, ids, objs, acts, strokes, touch, crop, pt: (i) => at(objs()[ids[i]]) };
}
const drag = (r, from, to) => {
  r.touch('pointerdown', r.pt(from));
  for (let i = from + 1; i <= to; i++) { r.touch('pointermove', r.pt(i)); r.w.frame(); }
  r.touch('pointerup', r.pt(to));
};
/** The finger rests at the edge: the view waits a quarter of a second before it follows (a row that ends there is finished). */
const rest = async (r) => { r.w.frame(); await new Promise((f) => { setTimeout(f, 330); }); };
const freshly = (r, id) => r.crop(id) && r.crop(id).readyAt > r.store.now();

test('a finger from a ripe plot harvests the row and plants the same again, empties and all, in one act a frame', async () => {
  const r = await row(['ripe', 'ripe', 'empty', 'ripe']);
  const wheat = r.store.state.farm.inventory.wheat ?? 0;
  drag(r, 0, 3);
  assert.ok(r.ids.every((id) => freshly(r, id) && r.crop(id).def === 'wheat'), 'the whole row grows');
  assert.equal(r.store.state.farm.inventory.wheat, wheat + 3 * cropOf('wheat').yield);
  assert.ok(r.acts.every(([type]) => type === 'sweep'), JSON.stringify(r.acts));
  assert.deepEqual(r.acts[0][1], { ids: [r.ids[0]], crop: 'same' });
  assert.equal(r.acts.flatMap(([, a]) => a.ids).length, 4, 'each plot once');
  const end = r.strokes.at(-1);
  assert.deepEqual([end.verb, end.active, end.count, end.harvested, end.planted, end.bare, end.full, end.seed], ['sweep', false, 4, 3, 4, 0, 0, 'same']);
  r.h.flush();
  assert.deepEqual(JSON.parse(JSON.stringify(r.store.state)), JSON.parse(JSON.stringify(r.h.state)), 'the server agrees');
});

test('a tap on a ripe plot only harvests it; a drag from a growing crop or bare soil pans', async () => {
  const r = await row(['ripe', 'ripe', 'growing', 'empty']);
  const pans = [];
  r.w.view.camera.pan = (...a) => pans.push(a);
  r.touch('pointerdown', r.pt(0));
  r.touch('pointerup', r.pt(0));
  assert.deepEqual(r.acts.map(([t]) => t), ['harvest']);
  assert.equal(r.crop(r.ids[0]), null);
  for (const i of [2, 3]) {
    pans.length = 0;
    r.touch('pointerdown', r.pt(i));
    r.touch('pointermove', r.pt(1));
    r.w.frame();
    r.touch('pointerup', r.pt(1));
    assert.ok(pans.length > 0, `plot ${i}: the farm moved`);
    assert.equal(r.acts.length, 1, 'nothing sown or cut');
  }
});

test('the mouse: the press harvests at once, the drag makes it a sweep and plants the pressed plot too', async () => {
  const r = await row(['ripe', 'ripe', 'ripe']);
  const o = r.objs();
  r.ptr.down(o[r.ids[0]].x, o[r.ids[0]].z);
  assert.equal(r.crop(r.ids[0]), null, 'harvested on the press');
  r.ptr.move(o[r.ids[1]].x, o[r.ids[1]].z); r.w.frame();
  r.ptr.move(o[r.ids[2]].x, o[r.ids[2]].z); r.w.frame();
  r.ptr.up(o[r.ids[2]].x, o[r.ids[2]].z);
  assert.ok(r.ids.every((id) => freshly(r, id)), 'all three grow again');
  const end = r.strokes.at(-1);
  assert.deepEqual([end.verb, end.count, end.harvested, end.planted], ['sweep', 3, 3, 3]);
  // a click is still a harvest
  const q = await row(['ripe']);
  q.ptr.click(q.objs()[q.ids[0]].x, q.objs()[q.ids[0]].z);
  assert.equal(q.crop(q.ids[0]), null);
});

test('with a seed in the Hand the sweep plants that seed; the strip\'s choice wins, in the middle of a stroke too', async () => {
  const r = await row(['ripe', 'ripe', 'ripe', 'ripe']);
  for (const s of [r.store.state, r.h.state]) s.farm.xp = xpForLevel(6);
  const seeds = r.c.seeds().filter((x) => x !== 'wheat');
  assert.equal(r.c.sweepSeed, 'same');
  r.c.setTool('hand', { crop: seeds[0], plant: true });
  assert.equal(r.c.sweepSeed, seeds[0]);
  r.touch('pointerdown', r.pt(0));
  r.touch('pointermove', r.pt(1)); r.w.frame();
  assert.equal(r.c.setSweepSeed('same'), true);
  r.touch('pointermove', r.pt(2)); r.w.frame();
  r.touch('pointermove', r.pt(3)); r.w.frame();
  r.touch('pointerup', r.pt(3));
  assert.deepEqual(r.ids.map((id) => r.crop(id).def), [seeds[0], seeds[0], 'wheat', 'wheat']);
  assert.equal(r.c.setSweepSeed('nope'), false);
  assert.equal(r.c.setSweepSeed(null), true);
  assert.equal(r.c.sweepSeed, seeds[0], 'by itself again');
  assert.equal(r.c.tool.sweep, seeds[0], 'the ui reads it from the tool');
  // the picker's command says where the finger was
  r.c.setTool('hand');
  const q = await row(['empty']);
  q.touch('pointerdown', q.pt(0)); q.touch('pointerup', q.pt(0));
  assert.deepEqual([q.commands.at(-1).cmd, q.commands.at(-1).cx, q.commands.at(-1).cy], ['seedPicker', q.pt(0).x, q.pt(0).y]);
});

test('out of coins: the harvest goes on to the end and one line says how many plots are empty', async () => {
  const r = await row(['ripe', 'ripe', 'ripe', 'ripe']);
  const price = cropOf('wheat').seed;
  for (const s of [r.store.state, r.store.confirmed ?? r.store.state]) s.farm.wallet.coins = price * 2;
  r.h.state.farm.wallet.coins = price * 2;
  drag(r, 0, 3);
  const end = r.strokes.at(-1);
  assert.equal(end.harvested, 4);
  assert.ok(end.bare >= 1 && end.planted + end.bare === 4, JSON.stringify(end));    // (a quest's coins may pay for one more)
  assert.equal(r.toasts.length, 1);
  assert.match(String(r.toasts[0][0]), new RegExp(`coins for seeds: ${end.bare} plot`));
});

test('two fingers in the middle of a sweep: the stroke ends where it is, the view moves, nothing more is cut', async () => {
  const r = await row(['ripe', 'ripe', 'ripe', 'ripe']);
  r.touch('pointerdown', r.pt(0));
  r.touch('pointermove', r.pt(1)); r.w.frame();
  r.touch('pointerdown', { x: r.pt(1).x + 200, y: r.pt(1).y + 200 }, 6);
  assert.equal(r.c.stroke, null);
  r.touch('pointermove', r.pt(3)); r.w.frame();
  r.touch('pointerup', { x: r.pt(1).x + 200, y: r.pt(1).y + 200 }, 6);
  r.touch('pointermove', r.pt(2)); r.w.frame();
  r.touch('pointerup', r.pt(2));
  assert.deepEqual(r.ids.map((id) => freshly(r, id)), [true, true, false, false]);
});

test('the view follows a stroke at the edge of the free screen, toward that edge only, and stops when nothing is left', async () => {
  const r = await row(['ripe', 'ripe', 'ripe']);
  const pans = [];
  const W = r.w.canvas.getBoundingClientRect();
  r.w.view.camera.pan = (a, b, soft) => pans.push([a, b, soft]);
  const p0 = r.pt(0);
  // the HUD's bars: the free part of the screen reaches 110 px above and below the row
  r.w.view.insets = { top: p0.y - 110, right: 0, bottom: W.height - p0.y - 110, left: 0 };
  const low = { x: W.width / 2, y: p0.y + 109 };
  r.touch('pointerdown', p0);
  r.touch('pointermove', r.pt(1)); r.w.frame();
  assert.equal(pans.length, 0, 'in the middle: still');
  r.touch('pointermove', low);
  for (let i = 0; i < 4; i++) r.w.frame();
  assert.equal(pans.length, 0, 'a finger that has only just come there: still');
  await rest(r);
  for (let i = 0; i < 4; i++) r.w.frame();
  assert.ok(pans.length >= 3, 'a still finger at the edge keeps the view moving');
  assert.ok(pans.every(([a, b, soft]) => a === 0 && b < 0 && !soft), `toward the bottom only: ${JSON.stringify(pans[0])}`);
  const n = pans.length;
  let gone = 0;
  for (let i = 0; i < 400 && gone < 60; i++) { const k = pans.length; r.w.frame(); await new Promise((f) => { setTimeout(f, 4); }); gone += pans.length === k; }
  assert.ok(pans.length > n && gone >= 60, `it gives up by itself: ${pans.length} moves`);
  const far = pans.reduce((s, [a, b]) => s + Math.hypot(a, b), 0);
  assert.ok(far > 3 && far < 7, `${far.toFixed(1)} tiles with nothing to do`);
  r.touch('pointerup', low);
  pans.length = 0;
  r.w.frame();
  assert.equal(pans.length, 0);
});

test('what the finger drew before the view slides at the edge counts where it was drawn: a slow frame loses no plot', async () => {
  const r = await row(['ripe', 'ripe', 'ripe', 'ripe']);
  const W = r.w.canvas.getBoundingClientRect();
  const p0 = r.pt(0);
  r.w.view.insets = { top: 0, right: 0, bottom: W.height - p0.y - 50, left: 0 };      // below the row begins the bottom edge's band
  // the view's slide: after it every point of the screen lies over another piece of the farm, far from the row
  let slid = 0;
  const { pick, probe } = r.w.view;
  const over = (fn) => (n) => (slid ? null : fn.call(r.w.view, n));
  r.w.view.pick = over(pick);
  if (probe) r.w.view.probe = over(probe);
  r.w.view.camera.pan = () => { slid += 1; };
  const low = { x: r.pt(3).x, y: p0.y + 30 };
  r.touch('pointerdown', p0);
  r.touch('pointermove', { x: p0.x, y: low.y });
  await rest(r);
  assert.equal(slid, 0);
  for (const at1 of [r.pt(1), r.pt(2), r.pt(3), low]) r.touch('pointermove', at1);        // one slow frame saw them all
  r.w.frame();
  assert.equal(slid, 1, 'the view moved in that frame');
  r.touch('pointerup', low);
  assert.deepEqual(r.ids.map((id) => freshly(r, id)), [true, true, true, true]);
});

test('upright, the column of buttons at the top right is no edge: the farm holds still under a turning stroke; sideways it is one', async () => {
  for (const [name, box, follows] of [['upright', { width: 390, height: 844 }, false], ['sideways', { width: 844, height: 390 }, true]]) {
    const r = await row(['ripe', 'ripe']);
    const pans = [];
    r.w.view.camera.pan = (...a) => pans.push(a);
    r.w.view.insets = { top: 0, right: 68, bottom: 0, left: 0 };
    r.w.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: box.width, bottom: box.height, ...box });
    const y = box.height / 2;
    // the rig's 64 x 64 tiles fill whatever box the canvas has
    const pt = (i) => ({ x: (r.pt(i).x / (64 * PX)) * box.width, y: (r.pt(i).y / (64 * PX)) * box.height });
    r.touch('pointerdown', pt(0));
    r.touch('pointermove', { x: box.width / 2, y }); r.w.frame();
    assert.equal(pans.length, 0, `${name}: a stroke in the middle`);
    r.touch('pointermove', { x: box.width - 66, y });              // where a row of the field turns on an iPhone 13
    await rest(r);
    for (let i = 0; i < 3; i++) r.w.frame();
    assert.equal(pans.length > 0, follows, name);
    r.touch('pointermove', { x: box.width - 6, y });
    await rest(r);
    for (let i = 0; i < 3; i++) r.w.frame();
    assert.ok(pans.length > 0, `${name}: at the screen's own edge the view follows`);
    r.touch('pointerup', { x: box.width - 6, y });
  }
});

test('"finger" tells the ui when the farm is held (celebrations wait), and the chip names the sweep in both languages', async () => {
  const r = await row(['ripe']);
  const seen = [];
  r.c.on('finger', (f) => seen.push([f.down, f.n]));
  r.touch('pointerdown', r.pt(0));
  assert.equal(r.c.fingerDown, true);
  r.touch('pointerdown', { x: 500, y: 400 }, 6);
  r.touch('pointerup', { x: 500, y: 400 }, 6);
  r.touch('pointerup', r.pt(0));
  assert.deepEqual(seen, [[true, 1], [true, 2], [true, 1], [false, 0]]);
  assert.equal(r.c.fingerDown, false);
  assert.deepEqual(strokeChip({ verb: 'sweep', count: 12, item: 'wheat' }), { item: 'wheat', text: EN.default['v2-input.sweep.chip'], n: 12 });
  assert.deepEqual(Object.keys(EN.default), Object.keys(BG.default));
});

test('a sweep that passes a tall thing (its pick names a tile far away) goes on over the ground: nothing it did not touch', async () => {
  const r = await row(['ripe', 'ripe', 'ripe', 'ripe']);
  const { pick } = r.w.view;
  const other = plotsSorted(r.store.state).filter((id) => !r.ids.includes(id));
  const barn = Object.entries(r.objs()).find(([, o]) => o.def === 'barn');
  assert.ok(barn, 'a barn on the farm');
  const over = r.objs()[r.ids[1]];                               // its roof is in front of the second plot
  r.w.view.pick = (n) => { const p = pick(n); return p && p.x === over.x && p.z === over.z ? { ...p, kind: 'object', id: barn[0], x: barn[1].x, z: barn[1].z, px: over.x + 0.5, pz: over.z + 0.5 } : p; };
  drag(r, 0, 3);
  assert.ok(r.ids.every((id) => freshly(r, id)), 'the whole row, the one behind the roof too');
  assert.deepEqual(r.acts.flatMap(([, a]) => a.ids).sort(), [...r.ids].sort(), 'and no other plot');
  assert.ok(other.every((id) => !r.crop(id)));
});

test('a pet on a plot: the Seed Bag plants the plot, the Hand still means the pet', async () => {
  const r = await row(['empty', 'empty']);
  const { pick } = r.w.view;
  r.w.view.pick = (n) => { const p = pick(n); return p ? { kind: 'pet', owner: 'p1', x: p.x, z: p.z, px: p.x + 0.5, pz: p.z + 0.5 } : p; };
  const tap = () => { r.touch('pointerdown', r.pt(0)); r.touch('pointerup', r.pt(0)); r.w.frame(); };
  tap();
  assert.equal(r.crop(r.ids[0]), null, 'the Hand plants nothing there');
  r.c.setTool('seed_bag', { crop: 'wheat' });
  r.h.clock.advance(1000);
  tap();
  assert.equal(r.crop(r.ids[0])?.def, 'wheat');
});
