// v2: the tracker says where. Ripe crops in three places are three places, the biggest first, each with a name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placesOf, goalSpots, landmarkBy, whereText, WHERE } from '../public/js/ui/where.js';
import { makeFarm, T0 } from './helpers.js';
import en from '../public/js/i18n/en/v2-uicore.js';
import bg from '../public/js/i18n/bg/v2-uicore.js';

const row = (x, z, n, more = {}) => Array.from({ length: n }, (_, i) => ({ x: x + i, z, ...more }));

test('things near each other are one place, the biggest first; under glass is a place of its own', () => {
  const far = placesOf([...row(10, 10, 3), ...row(10 + 2 + WHERE.gap + 1, 10, 5)]);
  assert.deepEqual(far.map((p) => p.n), [5, 3]);
  assert.equal(far[0].x, 20, 'the middle one of five');
  assert.equal(placesOf([...row(10, 10, 3), ...row(12 + WHERE.gap, 10, 5)]).length, 1, 'a path between two rows does not part them');
  assert.deepEqual(placesOf([...row(10, 10, 2), ...row(10, 11, 4, { gh: true })]).map((p) => [p.n, p.gh]), [[4, true], [2, false]]);
  assert.deepEqual(placesOf([]), []);
  const spots = [...row(3, 3, 4), ...row(30, 30, 4), ...row(3, 30, 4)];
  assert.deepEqual(placesOf(spots), placesOf([...spots].reverse()), 'the order of the farm\'s ids does not matter');
});

test('the card\'s things are what the rules count, and a place is named by what stands beside it', () => {
  const s = makeFarm();
  const objs = s.farm.objects;
  const plots = Object.keys(objs).filter((id) => objs[id].def === 'plot');
  assert.equal(goalSpots(s, { kind: 'plant' }, T0).length, plots.filter((id) => !objs[id].crop).length);
  objs[plots[0]].crop = { def: 'wheat', by: 'p1', at: T0 - 9e6, readyAt: T0 - 1 };
  objs[plots[1]].crop = { def: 'wheat', by: 'p1', at: T0, readyAt: T0 + 1 };
  assert.deepEqual(goalSpots(s, { kind: 'collect', domain: 'fields' }, T0).map((p) => [p.x, p.z]), [[objs[plots[0]].x, objs[plots[0]].z]]);
  assert.equal(goalSpots(s, { kind: 'order' }, T0), null);
  const barn = Object.values(objs).find((o) => o.def === 'barn');
  assert.equal(landmarkBy(s, { x: barn.x + 3, z: barn.z + 5 }), 'barn', 'beside its far edge counts');
  assert.equal(landmarkBy(s, { x: 5, z: 5, gh: true }), 'greenhouse');
  assert.equal(landmarkBy(s, { x: 900, z: 900 }), null);
  assert.match(whereText(s, [{ n: 11, x: barn.x + 4, z: barn.z }, { n: 2, x: 1, z: 1 }], 0), /^11 by the .*Barn · place 1 of 2$/);
});

test('both languages have the same words with the same gaps', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(bg).sort());
  const gaps = (x) => [...x.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort().join();
  for (const k of Object.keys(en)) assert.equal(gaps(en[k]), gaps(bg[k]), k);
});
