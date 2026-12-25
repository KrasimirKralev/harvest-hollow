// The phone's Back closes the top thing (v2, glitch 2): a panel, a menu, the build tray, the room, the tool in the hand,
// as Esc does. With nothing open it says so once; the next Back leaves the farm.
//
//   createBack({ close, warn, win?, spare? }) -> { fill(), depth }
//       close()   put the top thing away; true when there was one      warn()   "Press Back again to leave"
//
// The page keeps a few entries of its own above the one it was opened with, each marked { hhBack: 1, 2, 3 }. They are
// pushed only while a finger or a key is handled: Chrome steps over entries a page added by itself, so one pushed from
// inside a Back would send the next Back out of the game. Two or three quick Backs are therefore paid for in advance, and
// the next touch tops them up. A reload keeps the entries and their marks: the page reads its place and adds nothing.
export const BACK = Object.freeze({ spare: 3 });

const MARK = 'hhBack';
export const depthOf = (state) => (Number.isInteger(state?.[MARK]) && state[MARK] >= 0 ? state[MARK] : null);

export function createBack({ close, warn, win = globalThis.window, spare = BACK.spare }) {
  const { history } = win;
  let depth = depthOf(history.state);
  let going = false;                 // the game's own way down to the first entry, not a Back of the player's
  const mark = (n) => ({ ...(history.state && typeof history.state === 'object' ? history.state : {}), [MARK]: n });
  // Safari throws past 100 entries in 30 s, a sandboxed frame always: the game goes on without
  const quiet = (fn) => { try { fn(); return true; } catch { return false; } };
  if (depth === null) { depth = 0; quiet(() => history.replaceState(mark(0), '')); }

  function fill() {
    if (going) return;
    while (depth < spare && quiet(() => history.pushState(mark(depth + 1), ''))) depth++;
  }

  win.addEventListener('popstate', (ev) => {
    const to = depthOf(ev.state);
    const was = depth;
    // an entry that is not ours (a link to a #part of the page): it is the new ground
    if (to === null) { depth = 0; going = false; quiet(() => history.replaceState(mark(0), '')); return; }
    depth = to;
    if (going) { going = to > 0; return; }
    if (to >= was) return;                                       // Forward
    if (close()) return;
    warn();
    // straight down to the first entry, so the next Back is the one that leaves
    if (to > 0) { going = true; quiet(() => history.go(-to)); }
  });
  // a finger's `pointerdown` is no user gesture yet; its `pointerup` and its click are. A press that is itself a Back or
  // Forward (the mouse's side buttons, Alt+Left, Cmd+[) must not pay for more of them, or the page could never be left
  const isTravel = (ev) => ev.button > 2 || ev.altKey || ev.metaKey || /^(Alt|Meta|BrowserBack|BrowserForward|GoBack)$/.test(ev.key ?? '');
  const onPress = (ev) => { if (depth < spare && ev.isTrusted !== false && !isTravel(ev)) fill(); };
  for (const type of ['pointerup', 'click', 'keydown']) win.addEventListener(type, onPress, { capture: true, passive: true });

  return { fill, get depth() { return depth; } };
}
