// v2, input lane: the tool in hand survives a reload of the page (sessionStorage 'hh.tool'): the field tools, the Hand
// with its seed, the sweep's seed; never the Hammer, never a tool the farm has not unlocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { controllerRig } from './helpers/ui-shell.js';

const bag = new Map();
globalThis.sessionStorage = { getItem: (k) => bag.get(k) ?? null, setItem: (k, v) => { bag.set(k, String(v)); }, removeItem: (k) => bag.delete(k) };

test('a reload gives the same tool back', async () => {
  bag.clear();
  const a = await controllerRig();
  assert.equal(a.c.tool.id, 'hand', 'a new tab starts with the Hand');
  assert.equal(a.c.setTool('sickle'), true);
  assert.equal((await controllerRig()).c.tool.id, 'sickle');
  a.c.setTool('hand', { crop: 'wheat', plant: true });
  const b = await controllerRig();
  assert.deepEqual([b.c.tool.id, b.c.tool.seeding, b.c.tool.crop, b.c.sweepSeed], ['hand', true, 'wheat', 'wheat']);
  b.c.setTool('hand');
  assert.equal((await controllerRig()).c.tool.seeding, false, 'a seed put away stays away');
  b.c.setSweepSeed('wheat');
  assert.equal((await controllerRig()).c.sweepSeed, 'wheat');
});

test('never the Hammer, a locked tool or a broken note', async () => {
  bag.clear();
  const a = await controllerRig();
  a.c.setTool('sickle');
  a.c.setTool('hammer');
  assert.equal((await controllerRig()).c.tool.id, 'sickle', 'what was in hand before the build mode');
  for (const v of ['{"id":"hammer"}', '{"id":"no_such_tool"}', '"x"', '[1]', '{', 'null', '{"id":"hand","seeding":true,"sweep":"no_such_crop"}']) {
    bag.clear(); bag.set('hh.tool', v);
    const r = await controllerRig();
    assert.equal(r.c.tool.id, 'hand', v);
    assert.equal(r.c.tool.seeding, false, v);
    assert.equal(r.c.sweepSeed, 'same', v);
  }
});
