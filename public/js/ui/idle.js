// What opens by itself waits until the farmer is free (QA r3 R3-1, D3-1, D3-2): the league's and the Fair's results, the
// duel's, the welcome card, the farm's name. Each asked for itself, once, and in its own words: the results slid up under a
// sweeping finger and over the object in the hand, the welcome card gave up for the visit when anything lay on top.
//
//   createIdle({ ui, controller }) -> { why(over?), when(key, fn, { order, over, wait }) }
//     why()    what keeps the farmer busy: 'panel', 'show' (a flight, a prize), 'finger', 'build', 'hand', 'scene', 'typing'; '' = free
//     when()   runs fn at once when the farmer is free, else as soon as they are; one waits per key, one opens at a time, the
//              lowest `order` first. over: the sheet it may lie on. wait: asked again each time, true = not yet
const POLL_MS = 400;
/** The finger left the farm this long ago: a sweep of ten strokes is one piece of work. */
const FARM_MS = 2500;
/** Seeds or a tool in the hand and no touch for so long: they lie there, nobody works with them (a phone keeps its last tool). */
const HAND_MS = 12_000;
export const ORDER = Object.freeze({ league: 1, fair: 2, duel: 3, recap: 4, naming: 5 });

export function createIdle({ ui, controller, win = globalThis, now = () => performance.now() }) {
  let touched = -Infinity;            // any finger or key
  let farmed = -Infinity;             // a finger on the farm
  let timer = 0;
  let calm = 0;                       // polls in a row that found the farmer free: a sheet that closes may bring the next one
  const list = [];
  const touch = (e) => {
    if (e.type === 'pointermove' && !e.buttons) return;
    touched = now();
    if (e.target?.id === 'world') farmed = touched;
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'keydown']) win.addEventListener?.(type, touch, { capture: true, passive: true });

  function why(over = null) {
    const top = ui.panels.top();
    if (top && top !== over) return 'panel';
    if (ui.momentsHeld) return 'show';
    const tool = controller?.tool;
    if (controller?.stroke || controller?.fingerDown || now() - farmed < FARM_MS) return 'finger';
    // an object to place; the golden brush, the matchmaker, the rod
    if (tool?.build || (controller?.mode && controller.mode !== 'interior')) return 'build';
    if (tool && (tool.id !== 'hand' || tool.seeding) && now() - touched < HAND_MS) return 'hand';
    const on = win.document?.body?.classList;
    if (on?.contains('celebrating') || on?.contains('hud-hidden')) return 'scene';
    const field = win.document?.activeElement;
    if (field && /^(INPUT|TEXTAREA)$/.test(field.tagName) && field.type !== 'checkbox' && field.type !== 'range') return 'typing';
    return '';
  }

  const next = () => list.find((x) => !why(x.over) && !x.wait?.());
  function go(x) {
    list.splice(list.indexOf(x), 1);
    calm = 0;
    try { x.fn(); } catch (err) { console.error(`${x.key} did not open`, err); }
  }
  function poll() {
    const x = next();
    calm = x ? calm + 1 : 0;
    if (calm > 1) go(x);
    if (!list.length) { clearInterval(timer); timer = 0; }
  }
  function when(key, fn, { order = ORDER[key] ?? 9, over = null, wait = null } = {}) {
    const at = list.findIndex((x) => x.key === key);
    if (at >= 0) list.splice(at, 1);
    const x = { key, fn, order, over, wait };
    list.push(x);
    list.sort((a, b) => a.order - b.order);
    if (next() === x) { go(x); return; }
    if (timer) return;
    calm = 0;
    timer = setInterval(poll, POLL_MS);
    timer?.unref?.();
  }
  return { why, when };
}
