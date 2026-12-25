// The window's size in CSS px, read once and again only after a resize (v2, S1). `window.innerWidth` looks free, but
// after a DOM write it makes the browser lay the whole page out: every planted plot asked for it (sound panning, the
// interface scale), 90-270 ms of a 40-plot stroke on a slow phone. Owned by the input lane; anyone may read it.
//
//   screenW() / screenH() -> CSS px (0 where there is no window)
//   refreshScreen()       read it again now (a test, or a caller that knows better)
let w = 0;
let h = 0;
let wired = false;

export function refreshScreen() {
  w = Number(globalThis.innerWidth) || 0;
  h = Number(globalThis.innerHeight) || 0;
}
function wire() {
  // no resize to listen to (a bare test process): never cache, the size may be set later
  if (typeof globalThis.addEventListener !== 'function') { refreshScreen(); return; }
  if (!wired) {
    wired = true;
    // capture: before any other listener of the same resize asks
    globalThis.addEventListener('resize', refreshScreen, { capture: true, passive: true });
    refreshScreen();
  } else if (!w) refreshScreen();
}
export function screenW() { wire(); return w; }
export function screenH() { wire(); return h; }
