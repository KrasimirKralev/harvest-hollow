// The stroke engine (v2, S1): pointer moves only queue, the next frame walks every point the finger crossed and sends
// ONE act; a store that takes nothing for a moment loses no plot. The real controller on the real store and rules.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { controllerRig, target, plotsSorted, PX } from './helpers/ui-shell.js';
import { plain } from './helpers/client.js';

beforeEach(() => { globalThis.window = target(); });
const px = (x, z) => ({ clientX: (x + 0.5) * PX, clientY: (z + 0.5) * PX });
const touch = { pointerType: 'touch' };

/** Every plot of the starter field in one serpentine: along a row, back along the next. */
function serpentine(s) {
  const o = (id) => s.farm.objects[id];
  const rows = new Map();
  for (const id of plotsSorted(s)) { const z = o(id).z; if (!rows.has(z)) rows.set(z, []); rows.get(z).push(id); }
  return [...rows.values()].flatMap((r, i) => (i % 2 ? r.reverse() : r));
}

test('a slow frame that merged a whole serpentine into one move still plants every plot, in one act', async () => {
  for (const kind of [touch, {}]) {
    const { h, store, c, ptr, w } = await controllerRig();
    const o = (id) => store.state.farm.objects[id];
    c.setTool('seed_bag', { crop: 'wheat' });
    const path = serpentine(store.state);
    const acts = [];
    const act = store.act.bind(store);
    store.act = (type, args, opt) => { acts.push([type, args]); return act(type, args, opt); };
    const [first, last] = [path[0], path.at(-1)];
    ptr.down(o(first).x, o(first).z, kind);
    if (kind === touch) ptr.move(o(first).x + 2, o(first).z, { ...kind });     // past the slop: the stroke starts
    acts.length = 0;
    // the browser woke late: one event, holding every point in between
    ptr.move(o(last).x, o(last).z, { ...kind, getCoalescedEvents: () => path.map((id) => px(o(id).x, o(id).z)) });
    assert.equal(acts.length, 0, 'a move only queues: nothing is predicted between frames');
    w.frame();
    assert.equal(acts.length, 1, 'the frame sends one act for all of them');
    ptr.up(o(last).x, o(last).z, kind);
    assert.deepEqual(path.filter((id) => !o(id).crop), [], `${kind === touch ? 'finger' : 'mouse'}: no plot left behind`);
    h.flush();
    assert.deepEqual(plain(store.state), plain(h.state));
  }
});

test('the lift flushes: a stroke whose last points no frame has seen yet still counts them', async () => {
  const { store, c, ptr } = await controllerRig();
  const o = (id) => store.state.farm.objects[id];
  c.setTool('seed_bag', { crop: 'wheat' });
  const row = serpentine(store.state).slice(0, 4);
  ptr.down(o(row[0]).x, o(row[0]).z, touch);
  for (const id of row.slice(1)) ptr.move(o(id).x, o(id).z, touch);
  ptr.up(o(row.at(-1)).x, o(row.at(-1)).z, touch);
  assert.deepEqual(row.filter((id) => !o(id).crop), []);
});

test('several moves between two frames are one act, and the hover follows the last one', async () => {
  const { store, c, ptr, w } = await controllerRig();
  const o = (id) => store.state.farm.objects[id];
  c.setTool('seed_bag', { crop: 'wheat' });
  const row = serpentine(store.state).slice(0, 4);
  ptr.down(o(row[0]).x, o(row[0]).z);
  const seq = store.seq;
  for (const id of row.slice(1)) ptr.move(o(id).x, o(id).z);
  w.frame();
  assert.equal(store.seq - seq, 1);
  assert.equal(c.hover.id, row.at(-1));
  ptr.up(o(row.at(-1)).x, o(row.at(-1)).z);
});

test('a store that takes nothing for a moment loses no plot: the stroke asks again', async () => {
  const { store, c, ptr, w, toasts } = await controllerRig();
  const o = (id) => store.state.farm.objects[id];
  c.setTool('seed_bag', { crop: 'wheat' });
  const row = serpentine(store.state).slice(0, 4);
  let stuck = false;
  Object.defineProperty(store, 'stale', { get: () => stuck, configurable: true });
  ptr.down(o(row[0]).x, o(row[0]).z);
  stuck = true;
  ptr.move(o(row[1]).x, o(row[1]).z);
  ptr.move(o(row[2]).x, o(row[2]).z);
  w.frame();
  assert.equal(o(row[1]).crop, null);
  stuck = false;
  ptr.move(o(row[3]).x, o(row[3]).z);
  w.frame();
  assert.deepEqual(row.filter((id) => !o(id).crop), [], 'the two it was refused are planted with the next frame');
  // stuck to the very end: it says so once instead of leaving them silently
  const rest = serpentine(store.state).slice(4, 7);
  ptr.up(o(row[3]).x, o(row[3]).z);
  ptr.down(o(rest[0]).x, o(rest[0]).z);
  stuck = true;
  ptr.move(o(rest[2]).x, o(rest[2]).z);
  toasts.length = 0;
  ptr.up(o(rest[2]).x, o(rest[2]).z);
  assert.deepEqual(toasts.map((t) => t[0]), ['OFFLINE']);
});
