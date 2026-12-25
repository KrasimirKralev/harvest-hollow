// v2 (glitch 12): a shelf of cards keeps every element whose card has not changed, shows the first screen with the tap
// and brings the rest in slices; what is on it at the end is the list, whatever happened on the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShelf, SHELF } from '../public/js/ui/panels/shelf.js';

function fakeGrid() {
  const kids = [];
  const off = (el) => { const i = kids.indexOf(el); if (i >= 0) kids.splice(i, 1); };
  return {
    children: kids,
    get lastElementChild() { return kids.at(-1); },
    insertBefore(el, ref) { off(el); kids.splice(ref ? kids.indexOf(ref) : kids.length, 0, el); },
    names: () => kids.map((k) => k.name).join(' '),
    off,
  };
}
function rig() {
  const frames = [];
  const grid = fakeGrid();
  let clock = 0;
  let made = 0;
  const shelf = createShelf(grid, { raf: (f) => frames.push(f), now: () => (clock += 2), wide: () => false });
  const card = (name, sig = '') => ({ key: name, sig, make: () => { made++; const el = { name: name + sig, remove: () => grid.off(el) }; return el; } });
  const flush = () => { let n = 0; while (frames.length) { n++; frames.shift()(); } return n; };
  return { grid, shelf, card, flush, frames, made: () => { const n = made; made = 0; return n; } };
}
const letters = (n) => Array.from({ length: n }, (_, i) => `c${i}`);

test('the first screen is there with the tap, the rest in slices, in order', () => {
  const r = rig();
  const names = letters(30);
  r.shelf.fill(names.map((n) => r.card(n)));
  assert.equal(r.grid.children.length, SHELF.first);
  assert.ok(r.flush() > 2, 'more than one slice');
  assert.equal(r.grid.names(), names.join(' '));
  assert.equal(r.made(), 30);
});

test('one card changed: one card is built', () => {
  const r = rig();
  const names = letters(30);
  r.shelf.fill(names.map((n) => r.card(n)));
  r.flush();
  r.made();
  const before = [...r.grid.children];
  r.shelf.fill(names.map((n) => r.card(n, n === 'c17' ? '!' : '')));
  assert.equal(r.frames.length, 0, 'nothing is put off');
  assert.equal(r.made(), 1);
  assert.equal(r.grid.names(), names.join(' ').replace('c17', 'c17!'));
  assert.equal(r.grid.children.filter((k, i) => k === before[i]).length, 29, 'every other element stands');
});

test('changed again before the slices are done: the end is the last list, nothing built twice', () => {
  const r = rig();
  const names = letters(30);
  r.shelf.fill(names.map((n) => r.card(n)));
  r.frames.shift()();
  const other = ['x', ...names.slice(3, 25), 'y'];
  r.shelf.fill(other.map((n) => r.card(n)));
  r.flush();
  assert.equal(r.grid.names(), other.join(' '));
  assert.ok(r.made() <= 32, 'c0-c2, the new ones, and nothing twice');
  r.shelf.fill([r.card('z')]);
  r.flush();
  assert.equal(r.grid.names(), 'z');
});

test('asked for one card, the whole shelf is there at once; a closed panel builds nothing more', () => {
  const r = rig();
  r.shelf.fill(letters(30).map((n) => r.card(n)), { whole: true });
  assert.equal(r.grid.children.length, 30);
  const q = rig();
  q.shelf.fill(letters(30).map((n) => q.card(n)));
  q.shelf.stop();
  q.flush();
  assert.equal(q.grid.children.length, SHELF.first);
});
