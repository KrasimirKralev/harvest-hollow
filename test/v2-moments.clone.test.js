// Version 2, moments lane: the copy a transaction makes of every value (shared/rules/tx.js cloneJson) is structuredClone's
// for everything a farm can hold; only its time is another.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneJson, Tx, applyOps } from '../shared/rules/tx.js';

test('cloneJson copies like structuredClone: deep, own keys, no aliasing, no symbols', () => {
  const deep = { a: 1, b: [1, { c: null, d: 'x' }, []], e: { f: { g: true } }, u: undefined, 0: 'zero', [Symbol('cache')]: 1 };
  const c = cloneJson(deep);
  assert.deepStrictEqual(c, structuredClone(deep));
  assert.equal(Object.getOwnPropertySymbols(c).length, 0);
  assert.notEqual(c.b, deep.b); assert.notEqual(c.b[1], deep.b[1]); assert.notEqual(c.e.f, deep.e.f);
  for (const v of [0, -1, '', 'word', true, null, undefined, NaN]) assert.ok(Object.is(cloneJson(v), v));
});

test('a key named __proto__ stays a key', () => {
  const evil = JSON.parse('{"__proto__": {"polluted": true}, "x": 1}');
  const c = cloneJson(evil);
  assert.ok(Object.hasOwn(c, '__proto__'));
  assert.equal(Object.getPrototypeOf(c), Object.prototype);
  assert.equal({}.polluted, undefined);
});

test('what is not plain JSON is copied or refused by structuredClone, as before', () => {
  const d = new Date(5);
  assert.deepEqual(cloneJson({ d }).d, d);
  assert.throws(() => cloneJson({ f() {} }));
  assert.throws(() => cloneJson(() => 1));
});

test('a transaction never aliases what it was given, and rolls back to the same farm', () => {
  const state = { farm: { inventory: { wheat: 3 }, objects: { a: { crop: { def: 'corn' } } } } };
  const before = JSON.stringify(state);
  const tx = new Tx(state);
  const crop = { def: 'wheat', by: 'p1' };
  tx.set(['farm', 'objects', 'a', 'crop'], crop);
  crop.def = 'changed';
  assert.equal(state.farm.objects.a.crop.def, 'wheat');
  assert.notEqual(tx.ops[0].v, state.farm.objects.a.crop);
  tx.inc(['farm', 'inventory', 'wheat'], 2);
  const copy = JSON.parse(before);
  applyOps(copy, tx.ops);
  assert.deepEqual(copy, state);
  tx.rollback();
  assert.equal(JSON.stringify(state), before);
});
