// A long list of cards that is drawn once and then only where it changed (v2, glitch 12): the Market's shelves and stacks,
// the Barn's rows.
//
//   const shelf = createShelf(gridElement)
//   shelf.fill(list, { first, whole })   list: [{ key, sig, make }]: `make()` builds the element when the key is new or its
//                                        signature is another; the first `first` new ones now, the rest in slices of a
//                                        frame, `whole`: all of them now (something looks for one of them)
//   shelf.stop()                         the panel closes: bring no more
import { phoneSheet } from './kit.js';

/**
 * The cards of a shelf, one element each (v2, glitch 12). A purchase changed one card and built 150 again; a tab built
 * all of its cards before it showed the first. Now a card whose signature stands keeps its element, the first screen of
 * new ones is there with the tap, and the rest follow in slices of a frame. `list`: [{ key, sig, make }].
 */
export const SHELF = Object.freeze({ first: 8, firstWide: 20, sliceMs: 8, grow: 1.6, sliceMax: 40 });
export function createShelf(grid, { raf = globalThis.requestAnimationFrame, now = () => performance.now(), wide = () => !phoneSheet() } = {}) {
  let have = new Map();          // key -> { sig, el }
  let run = 0;
  function fill(list, { whole = false, first: n = 0 } = {}) {
    const mine = ++run;
    const old = have;
    have = new Map();
    let i = 0;
    let made = 0;
    const put = () => {
      const { key, sig, make } = list[i];
      let x = old.get(key);
      if (!x || x.sig !== sig) { x = { sig, el: make() }; made++; }
      have.set(key, x);
      if (grid.children[i] !== x.el) grid.insertBefore(x.el, grid.children[i] ?? null);
      i++;
    };
    const done = () => { while (grid.children.length > list.length) grid.children[grid.children.length - 1].remove(); };
    const first = whole || typeof raf !== 'function' ? Infinity : n || (wide() ? SHELF.firstWide : SHELF.first);
    while (i < list.length && made < first) put();
    if (i >= list.length) { done(); return; }
    // what the shelf holds past the first screen stays where it is until its turn comes
    for (const [k, x] of old) if (!have.has(k)) have.set(k, x);
    // small steps while the sheet still slides, then longer ones: a finger that flings the list must not reach its end first
    let slice = SHELF.sliceMs;
    const step = () => {
      if (run !== mine) return;
      const end = now() + slice;
      slice = Math.min(SHELF.sliceMax, slice * SHELF.grow);
      do put(); while (i < list.length && now() < end);
      if (i < list.length) raf(step); else { const keys = new Set(list.map((c) => c.key)); for (const k of [...have.keys()]) if (!keys.has(k)) have.delete(k); done(); }
    };
    raf(step);
  }
  return { fill, stop: () => { run++; } };
}
