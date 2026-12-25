// v2 (S10): the pressed look follows the finger: on at once, off when it lifts, leaves or scrolls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachPress, pressable, PRESS } from '../public/js/ui/press.js';

function el(kind, { dead = false, parent = null } = {}) {
  const attrs = new Set();
  const e = { tagName: kind === 'words' ? 'P' : 'BUTTON', attrs, parent,
    setAttribute: (n) => attrs.add(n), removeAttribute: (n) => attrs.delete(n), matches: () => dead,
    closest: () => { for (let x = e; x; x = x.parent) if (x.tagName === 'BUTTON') return x; return null; },
    contains: (o) => { for (let x = o; x; x = x.parent) if (x === e) return true; return false; } };
  return e;
}
function stage() {
  const on = {};
  let t = 0;
  const queue = new Set();
  const root = { hidden: false, addEventListener: (type, fn) => (on[type] ??= []).push(fn) };
  const timers = { setTimeout: (fn, ms) => { const j = { fn, at: t + ms }; queue.add(j); return j; }, clearTimeout: (j) => queue.delete(j) };
  attachPress(root, { timers, now: () => t });
  return { root,
    fire: (type, ev = {}) => { for (const fn of on[type]) fn({ pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: 0, ...ev }); },
    pass: (ms) => { t += ms; for (const j of [...queue].sort((a, b) => a.at - b.at)) if (j.at <= t && queue.delete(j)) j.fn(); } };
}

test('down at once, up when it lifts, clean after the spring', () => {
  const s = stage();
  const b = el('button');
  const words = el('words', { parent: b });
  s.fire('pointerdown', { target: words });
  assert.deepEqual([...b.attrs], ['data-down'], 'the button round the words, in the same event');
  s.pass(200);
  s.fire('pointerup', { target: words });
  assert.deepEqual([...b.attrs], ['data-up']);
  s.pass(PRESS.upMs);
  assert.deepEqual([...b.attrs], []);
});

test('a quick tap is held long enough to be seen; a second one starts over', () => {
  const s = stage();
  const b = el('button');
  s.fire('pointerdown', { target: b });
  s.pass(8);
  s.fire('pointerup', { target: b });
  assert.ok(b.attrs.has('data-down'), 'still down');
  s.pass(PRESS.minMs);
  assert.deepEqual([...b.attrs], ['data-up']);
  s.fire('pointerdown', { target: b });
  assert.deepEqual([...b.attrs], ['data-down']);
  s.pass(PRESS.upMs + 50);
  assert.deepEqual([...b.attrs], ['data-down'], 'the first tap\'s spring does not take the second one\'s look');
});

test('a scroll, a slide off, a second finger and a page in the background let go at once', () => {
  const b = el('button');
  for (const [type, ev] of [['pointercancel', {}], ['pointermove', { clientY: PRESS.slop + 1 }], ['scroll', {}]]) {
    const s = stage();
    s.fire('pointerdown', { target: b });
    s.fire(type, { target: s.root, ...ev });
    assert.ok(!b.attrs.has('data-down'), type);
    b.attrs.clear();
  }
  const s = stage();
  const c = el('button');
  s.fire('pointerdown', { target: b });
  s.fire('pointermove', { clientX: 4 });
  assert.ok(b.attrs.has('data-down'), 'a finger is never quite still');
  s.fire('pointerdown', { target: c, pointerId: 2, isPrimary: false });
  assert.ok(!b.attrs.has('data-down') && !c.attrs.has('data-down'));
  s.fire('pointerdown', { target: b });
  s.root.hidden = true;
  s.fire('visibilitychange');
  assert.ok(!b.attrs.has('data-down'));
});

test('what cannot act does not give', () => {
  assert.equal(pressable(el('button', { dead: true })), null);
  assert.equal(pressable(el('words')), null);
  assert.equal(pressable(null), null);
});
