// v2 (glitch 2): Back on a phone. A fake browser history with Chrome's rule: an entry left without a touch is stepped over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBack, BACK, depthOf } from '../public/js/ui/back.js';

function browser(entries = [{ state: null }], at = entries.length - 1) {
  const on = {};
  const b = { entries, at, left: false, touched: false, queue: [] };
  const fire = (type, ev) => { for (const f of on[type] ?? []) f(ev); };
  const move = (to) => {
    if (to < 0 || b.entries[to].page) { b.left = true; return; }        // another page: this one hears nothing
    b.at = to;
    b.touched = false;
    fire('popstate', { state: b.entries[to].state });
  };
  b.win = {
    addEventListener: (t, f) => (on[t] ??= []).push(f),
    history: {
      get state() { return structuredClone(b.entries[b.at].state); },
      replaceState: (s) => { b.entries[b.at] = { ...b.entries[b.at], state: structuredClone(s) }; },
      pushState: (s) => {
        if (!b.touched) b.entries[b.at].skip = true;
        b.entries = [...b.entries.slice(0, b.at + 1), { state: structuredClone(s) }];
        b.at++;
      },
      go: (n) => b.queue.push(() => move(b.at + n)),
    },
  };
  /** The player's Back, with what the page asked for meanwhile done after it. */
  b.back = () => {
    let to = b.at - 1;
    while (to >= 0 && b.entries[to].skip) to--;
    move(to);
    while (b.queue.length) b.queue.shift()();
  };
  b.forward = () => { if (b.at < b.entries.length - 1) move(b.at + 1); };
  b.touch = () => { b.touched = true; for (const e of b.entries) delete e.skip; fire('pointerup', { isTrusted: true }); };
  b.key = (isTrusted, more = {}) => fire('keydown', { isTrusted, key: 'a', ...more });
  b.side = () => fire('pointerup', { isTrusted: true, button: 3 });
  return b;
}
function page(b, open = []) {
  const said = [];
  const back = createBack({ win: b.win, close: () => Boolean(open.pop()), warn: () => said.push('warn') });
  return { back, open, said };
}

test('Back closes the top thing, one by one, then says it once, then leaves', () => {
  const b = browser([{ page: 'a search', state: null }, { state: null }]);
  const p = page(b);
  b.touch();
  p.open.push('barn', 'settings');
  b.back(); assert.deepEqual(p.open, ['barn']);
  b.back(); assert.deepEqual(p.open, []);
  assert.deepEqual(p.said, []);
  b.back(); assert.deepEqual(p.said, ['warn']);
  assert.equal(depthOf(b.win.history.state), 0, 'on the first entry');
  assert.equal(b.left, false);
  b.back(); assert.equal(b.left, true, 'the next one leaves');
});

test('nothing open: one word, and the next Back leaves at once', () => {
  const b = browser();
  const p = page(b);
  b.touch();
  b.back(); assert.deepEqual(p.said, ['warn']); assert.equal(b.left, false);
  b.back(); assert.equal(b.left, true);
});

test('two Backs in a row without a touch between never leave the game while something was open', () => {
  const b = browser();
  const p = page(b, ['market']);
  b.touch();
  b.back(); b.back();
  assert.deepEqual([p.open.length, p.said.length, b.left], [0, 1, false]);
});

test('a touch after a Back pays for the next ones again', () => {
  const b = browser();
  const p = page(b);
  for (let i = 0; i < 8; i++) { b.touch(); p.open.push('x'); b.back(); assert.equal(p.open.length, 0); }
  assert.equal(p.said.length, 0);
  assert.equal(p.back.depth, BACK.spare - 1);
  assert.ok(b.entries.length <= BACK.spare + 1, 'the history does not grow');
  b.touch();
  b.back(); b.touch(); b.back();
  assert.equal(p.said.length, 2, 'a word again after a touch');
  assert.equal(b.left, false);
});

test('nothing is added before the first touch, nor by a key the game sends itself', () => {
  const b = browser();
  page(b);
  b.key(false);
  b.key(true, { key: 'ArrowLeft', altKey: true });      // Alt+Left and the mouse's Back button are Backs themselves
  b.key(true, { key: 'Meta', metaKey: true });
  b.side();
  assert.equal(b.entries.length, 1);
  b.key(true);
  assert.equal(b.entries.length, 1 + BACK.spare);
});

test('a reload keeps the place: no entry more, none dead', () => {
  const b = browser();
  page(b, ['market']);
  b.touch();
  const again = browser(b.entries, b.at);       // the same tab after F5: the entries and their marks, a new page
  const p = page(again);
  assert.equal(p.back.depth, BACK.spare);
  again.touch();
  assert.equal(again.entries.length, 1 + BACK.spare);
  again.back(); assert.deepEqual(p.said, ['warn']);
  again.back(); assert.equal(again.left, true);
});

test('what others keep in the state stays, Forward does nothing, a #link is new ground', () => {
  const b = browser([{ state: { theirs: 5 } }]);
  const p = page(b);
  b.touch();
  assert.equal(b.win.history.state.theirs, 5);
  p.open.push('a');
  b.back();
  p.open.push('b');
  b.forward();
  assert.deepEqual(p.open, ['b']);
  b.entries = [...b.entries.slice(0, b.at + 1), { state: null }];
  b.at++;
  p.back.fill();
  assert.equal(depthOf(null), null);
  assert.equal(depthOf({ hhBack: -1 }), null);
});

test('a browser that refuses entries does not break the game', () => {
  const b = browser();
  b.win.history.pushState = () => { throw new Error('SecurityError'); };
  b.win.history.replaceState = () => { throw new Error('SecurityError'); };
  const p = page(b);
  b.touch();
  assert.equal(p.back.depth, 0);
});
