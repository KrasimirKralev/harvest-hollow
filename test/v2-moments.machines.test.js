// Version 2, moments lane: where a machine drives and when each thing it works on changes (game/machine-run.js), and that
// a held object shows the farm as it is once its moment is there (render/stage.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupRun, fieldsOf, passes, planMachine, rounded, besideOf, stopAt, visitOrder, HOME_MS, STAY_MS } from '../public/js/game/machine-run.js';
import { MACHINE_LEAD_MS, machineWorkMs } from '../public/js/game/combo.js';
import { createStage } from '../public/js/render/stage.js';

const field = (x0, z0, w, h, tag = 'f') => Array.from({ length: w * h }, (_, i) => ({ id: `${tag}${i}`, x: x0 + (i % w) + 0.5, z: z0 + Math.floor(i / w) + 0.5 }));

test('the events of a run go to the plot, home, tree or workshop they happen at; the rest has no place', () => {
  const objects = { a: { def: 'plot', x: 1, z: 1 }, cow1: { def: 'cow', home: 'pen' }, pen: { def: 'cow_pasture', x: 5, z: 5 } };
  const m = {};
  const { groups, rest } = groupRun([
    [{ e: 'harvested', id: 'a' }, m], [{ e: 'planted', id: 'a' }, m], [{ e: 'collected', id: 'cow1' }, m], [{ e: 'fed', id: 'cow1' }, m],
    [{ e: 'levelUp', level: 3 }, m], [{ e: 'sold', id: 'gone' }, m],
  ], objects, (id) => ({ x: objects[id].x, z: objects[id].z }));
  assert.deepEqual(groups.map((g) => [g.id, [...g.ids], g.items.length]), [['a', ['a'], 2], ['pen', ['cow1'], 2]]);
  assert.deepEqual(rest.map(([ev]) => ev.e), ['levelUp', 'sold']);
});

test('the tractor passes every plot once, in the order it drives, and is done in five seconds', () => {
  for (const [w, h] of [[1, 1], [2, 1], [6, 4], [8, 6], [10, 10], [16, 14]]) {
    const plots = [...field(20, 30, w, h), ...field(40, 10, 3, 3, 'g')];
    const p = planMachine({ id: 'tractor', groups: plots, from: { x: 17, z: 35 } });
    assert.equal(p.at.length, plots.length);
    assert.equal(new Set(p.at.map(([g]) => g.id)).size, plots.length);
    let last = 0;
    for (const [, ms] of p.at) { assert.ok(ms >= last - 1e-6, 'in the order of the way'); last = Math.max(last, ms - 1); }
    assert.ok(p.at[0][1] >= MACHINE_LEAD_MS - 1, 'nothing changes before it is there');
    assert.ok(p.end <= 4200, `${w} x ${h}: ${p.end}`);
    assert.ok(p.total <= p.end + HOME_MS + 1);
    // the legs are one way without a gap in place or time
    p.legs.forEach((l, i) => { if (!i) return; const q = p.legs[i - 1]; assert.deepEqual(l.from, q.to); assert.ok(l.t0 >= q.t1 - 1e-6 && l.t1 >= l.t0 - 1e-6); });
  }
});

test('a field is worked back and forth from the side the tractor comes from; the nearest field first', () => {
  const f = field(20, 30, 9, 6);
  const near = field(18, 36, 3, 3, 'n');
  assert.equal(fieldsOf([...f, ...field(50, 50, 2, 2, 'z')], { x: 49, z: 49 })[0][0].id[0], 'z');
  const lanes = passes(f, { x: 30, z: 37 }, 3);
  assert.equal(lanes.length, 2);
  assert.ok(lanes[0].a.z > lanes[1].a.z, 'it starts at the near side');
  assert.ok(lanes[0].a.x > lanes[0].b.x && lanes[1].a.x < lanes[1].b.x, 'and turns round at the end');
  assert.equal(fieldsOf([...f, ...near], { x: 0, z: 0 }).length, 1, 'plots that touch are one field');
});

test('a stop is beside the home, never inside it, and one after another by the nearest way', () => {
  const homes = [{ id: 'h1', x: 10, z: 10, hx: 2, hz: 2, ids: [] }, { id: 'h2', x: 30, z: 10, hx: 1.5, hz: 2.5, ids: [] }, { id: 'h3', x: 18, z: 10, hx: 2, hz: 2, ids: [] }];
  assert.deepEqual(visitOrder(homes, { x: 0, z: 10 }).map((h) => h.id), ['h1', 'h3', 'h2']);
  for (const h of homes) for (const from of [{ x: 0, z: 0 }, { x: 40, z: 11 }, { x: h.x, z: 60 }]) {
    const s = besideOf(h, from);
    assert.ok(Math.abs(s.x - h.x) >= h.hx + 0.9 || Math.abs(s.z - h.z) >= h.hz + 0.9);
  }
  const p = planMachine({ id: 'feedcart', groups: homes, from: { x: 0, z: 10 } });
  assert.deepEqual(p.at.map(([g]) => g.id), ['h1', 'h3', 'h2']);
  assert.ok(Math.abs(p.at.at(-1)[1] - (MACHINE_LEAD_MS + machineWorkMs('feedcart', 3))) < 1);
});

test('S-11: a machine with one place to visit is there long enough to be seen, and nothing waits for that', () => {
  const homes = Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, x: 10 + i * 5, z: 10, hx: 1.5, hz: 1.5, ids: [] }));
  for (const id of ['foreman', 'feedcart', 'shaker']) for (const n of [1, 2, 3, 6, 12]) {
    const p = planMachine({ id, groups: homes.slice(0, n), from: { x: 0, z: 30 } });
    const first = p.at[0][1]; const last = p.at.at(-1)[1];
    assert.equal(first, MACHINE_LEAD_MS, 'the first result comes as soon as before');
    assert.ok(Math.abs(p.end - last - 420) < 1, 'the words, the level and the tally too');
    assert.ok(p.leave - first >= STAY_MS, `${id}, ${n}: out there for ${p.leave - first} ms`);
    assert.ok(p.total <= 5900, `${id}, ${n}: ${p.total}`);
    if (n > 4) assert.equal(p.leave, p.end, 'a long round goes home at once');
    const way = p.legs.find((l) => l.t0 >= p.end - 1);
    assert.ok(Math.abs(way.t0 - p.leave) < 1, 'it stands there until then');
  }
  const t = planMachine({ id: 'tractor', groups: field(20, 30, 1, 1), from: { x: 17, z: 35 } });
  assert.equal(t.leave, t.end, 'the tractor drives over its plots and off');
});

test('a stop is on a side the farmer sees when there is room, else where it comes from', () => {
  const mill = { x: 20, z: 40, hx: 1.5, hz: 1.5 };
  const north = { x: 20, z: 30 };                                    // behind it, seen from the camera (+x, +z)
  assert.deepEqual(stopAt(mill, north, () => true), { x: 22.6, z: 40 });
  assert.deepEqual(stopAt(mill, north, (x) => x < 22), { x: 20, z: 42.6 }, 'a neighbour on that side: the other one');
  assert.deepEqual(stopAt(mill, north, () => false), besideOf(mill, north));
  assert.deepEqual(stopAt(mill, north), besideOf(mill, north), 'nobody can tell: where it comes from');
});

test('the way out of its place goes through the gap in the fence, and home the same way', () => {
  const via = [{ x: 10, z: 42 }, { x: 10, z: 38 }];
  const p = planMachine({ id: 'shaker', groups: [{ id: 't', x: 14, z: 30, hx: 1, hz: 1 }], from: { x: 8, z: 42 }, via });
  assert.deepEqual(p.legs.slice(0, 2).map((l) => l.to), via);
  assert.deepEqual(p.legs.slice(-3).map((l) => l.to), [via[1], via[0], { x: 8, z: 42 }]);
});

test('a corner becomes a curve that keeps its ends', () => {
  const r = rounded([{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 4 }]);
  assert.deepEqual([r[0], r.at(-1)], [{ x: 0, z: 0 }, { x: 4, z: 4 }]);
  assert.ok(r.length > 4 && r.every((q) => !(q.x === 4 && q.z === 0)));
});

test('a held thing is free at its time, or at once when a finger is on it', () => {
  const s = createStage({ now: () => 0 });
  s.hold('a', 500); s.hold('b', 900);
  assert.equal(s.due(400), null);
  assert.equal(s.free('b'), true);
  assert.equal(s.free('b'), false);
  assert.deepEqual(s.due(600), ['a']);
  assert.equal(s.holding, 0);
});
