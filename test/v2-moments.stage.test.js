// v2, moments lane: the stage between the rules and the picture (public/js/render/stage.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actsOf, createStage, spread, STALE_MS } from '../public/js/render/stage.js';

const me = { by: 'p1', local: true };
const them = { by: 'p2', local: false };

test('an act is what came before its closing event, by the same farmer', () => {
  const acts = actsOf([
    [{ e: 'harvested', id: 'a', by: 'p1' }, me], [{ e: 'planted', id: 'a', by: 'p1' }, me], [{ e: 'swept', by: 'p1', harvested: 1 }, me],
    [{ e: 'harvested', id: 'b', by: 'p2' }, them], [{ e: 'machineRun', id: 'tractor', by: 'p2' }, them],
    [{ e: 'fed', id: 'c', by: 'p1' }, me],
  ]);
  assert.deepEqual(acts.map((a) => [a.head?.e ?? null, a.by, a.items.length]), [['swept', 'p1', 2], ['machineRun', 'p2', 1], [null, 'p1', 1]]);
});

test('another farmer in the middle starts an act of their own, and mine goes on after it as a new one', () => {
  const acts = actsOf([[{ e: 'harvested', id: 'a', by: 'p1' }, me], [{ e: 'harvested', id: 'b', by: 'p2' }, them], [{ e: 'swept', by: 'p1' }, me]]);
  assert.deepEqual(acts.map((a) => [a.by, a.head?.e ?? null, a.items.length]), [['p1', null, 1], ['p2', null, 1], ['p1', 'swept', 0]]);
});

test('a page the farm writes in the Memory Book does not cut a farmer\'s act in two', () => {
  const page = { e: 'memoryPage', n: 7, k: 'season', by: 'sys' };      // the first act of a new season (rules/actions/memory.js)
  const acts = actsOf([[{ e: 'crafted', id: 'a', by: 'p1' }, me], [page, me], [{ e: 'machineRun', id: 'foreman', by: 'p1' }, me]]);
  assert.deepEqual(acts.map((a) => [a.by, a.head?.e ?? null, a.items.map(([ev]) => ev.e)]), [['p1', 'machineRun', ['crafted', 'memoryPage']]]);
  // what the farm did on its own stays its own
  const own = actsOf([[{ e: 'harvested', id: 'a', by: 'p2' }, them], [page, { by: 'sys', local: false }]]);
  assert.deepEqual(own.map((a) => a.by), ['p2', 'sys']);
});

test('changes gather until a frame takes them, once', () => {
  const s = createStage({ now: () => 0 });
  assert.equal(s.changes(), null);
  s.note(new Set(['a', 'b']), new Set(['objects']));
  s.note(['b', 'c'], ['xp']);
  const c = s.changes();
  assert.deepEqual([...c.ids], ['a', 'b', 'c']);
  assert.deepEqual([...c.topics], ['objects', 'xp']);
  assert.equal(s.changes(), null);
});

test('a held object is due at its moment, never before, and only once', () => {
  let t = 0;
  const s = createStage({ now: () => t });
  s.hold('a', 100); s.hold('b', 300); s.hold('a', 50);          // a later hold never shortens an earlier one
  assert.equal(s.due(), null);
  t = 120;
  assert.deepEqual(s.due(), ['a']);
  assert.equal(s.held('a'), false);
  assert.equal(s.held('b'), true);
  assert.deepEqual(s.finish(), ['b']);
  assert.equal(s.running, false);
});

test('a frame takes only as many due things as it has room for; the rest stay held and come next, nearest first', () => {
  const s = createStage({ now: () => 0 });
  for (let i = 0; i < 10; i++) s.hold(`p${i}`, i * 10);
  assert.deepEqual(s.due(45, 3), ['p0', 'p1', 'p2']);
  assert.equal(s.held('p3'), true, 'due, but not shown: a tap can still free it');
  assert.equal(s.free('p3'), true);
  assert.deepEqual(s.due(45, 3), ['p4']);
  assert.equal(s.due(45, 3), null);
  assert.equal(s.holding, 5);
});

test('the timeline runs in order of time, never more than its share a frame, and a failing step stops nothing', () => {
  let t = 0;
  const s = createStage({ now: () => t });
  const ran = [];
  const err = console.error; console.error = () => {};
  try {
    s.at(20, () => ran.push('b')); s.at(10, () => ran.push('a')); s.at(20, () => { throw new Error('x'); }); s.at(30, () => ran.push('c'));
    s.step(); assert.deepEqual(ran, []);
    t = 25; s.step(); assert.deepEqual(ran, ['a', 'b']);
    for (let i = 0; i < 10; i++) s.at(40, () => ran.push(i));
    t = 50; assert.equal(s.step(t, 4), 4);
    assert.deepEqual(ran, ['a', 'b', 'c', 0, 1, 2]);
  } finally { console.error = err; }
});

test('events of a page that slept are not played late', () => {
  let t = 0;
  const s = createStage({ now: () => t });
  s.push({ e: 'harvested', id: 'a' }, me);
  t = STALE_MS + 1;
  s.push({ e: 'harvested', id: 'b' }, me);
  assert.deepEqual(s.acts().flatMap((a) => a.items.map(([ev]) => ev.id)), ['b']);
});

test('a big act is spread, but never past its cap', () => {
  assert.equal(spread(1), 0);
  assert.equal(spread(10), 30);
  assert.ok(Math.abs(spread(95) * 94 - 900) < 1e-9);
});
