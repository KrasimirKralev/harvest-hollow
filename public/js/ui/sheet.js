// How a phone's sheet moves (v2, S3): it opens moving before its content is built, closes with its content on it, and
// follows a finger from the grip, the title or the content itself (when that is scrolled to its top). Any moment of it
// can be caught. ui/index.js owns the panels; this file owns the frame's `transform` and the backdrop's dim.
//
//   const m = createSheet({ frame, scrim: () => el, on: { sheet, land, open, still }, dismiss, hold })
//       on.sheet()  is the panel a sheet right now   on.land()  docked right (a phone on its side)
//       on.open()   may a finger take it             on.still() no motion wished for
//       dismiss()   the sheet has left under the finger: close the panel      hold(bool)  a finger moves it
//   m.enter()                       slide in from where it is (closed, or half-way out)
//   m.leave({ delay = 0 }, done)    slide out from where it is, then done(); a new enter() calls it off
//   m.drop()                        stop everything, forget the place
//   flung(d, v, size)               does a sheet let go `d` px off its place at `v` px/s close? Pure.
//   pullOff(d)                      px on the screen for a finger `d` px away: 1:1 down, stiff up. Pure.
//
// Entering and leaving run on the compositor (Web Animations): the sheet glides while the main thread builds the list.
// Only what the finger touched runs on the spring. Real touch events, not pointer events: `touch-action: pan-y` (the
// lists' own scroll on iOS) makes the browser cancel the pointer as soon as a drag could be a scroll.
import { spring } from './spring.js';

export const SHEET = Object.freeze({
  inMs: 300, outMs: 200, headMs: 16, waitMs: 120,
  inEase: 'cubic-bezier(.16, 1, .3, 1)', outEase: 'cubic-bezier(.35, .2, .8, .6)',
  far: 0.33, farPx: 200,   // of its size, and never more than a thumb's pull: let go past this it closes
  ahead: 0.16,             // seconds: where the finger's speed would have taken it
  stiff: 0.35,             // pulled the wrong way
  slop: 6,                 // px before a finger is a drag
});

export function flung(d, v, size) {
  if (!(size > 0) || !Number.isFinite(d) || !(d > 0)) return false;
  const speed = Number.isFinite(v) ? v : 0;
  return d + SHEET.ahead * speed > Math.min(SHEET.farPx, SHEET.far * size);
}
export const pullOff = (d) => (d >= 0 ? d : d * SHEET.stiff);

const FIELD = 'input, textarea, select, [contenteditable="true"], [data-nodrag]';
const GRIP = '.hh-sheet-grip, .hh-panel-title';

export function createSheet({ frame: f, scrim, on, dismiss, hold = () => {} }) {
  let anim = null;               // the compositor's animation
  let sp = null;                 // the spring under a finger that let go
  let after = null;              // leave()'s done and its timer
  let at = 0;                    // px off its place while a finger or the spring moves it
  let drag = null;

  const land = () => on.land();
  const move = (p) => (land() ? `translate3d(${p}px, 0, 0)` : `translate3d(0, ${p}px, 0)`);
  const away = () => (land() ? 'translate3d(100%, 0, 0)' : 'translate3d(0, 100%, 0)');
  const size = () => (land() ? f.offsetWidth : f.offsetHeight);
  // the panels are zoomed by the player's text size: a finger's px on the screen are fewer of the sheet's own
  const zoom = () => { const z = Number.parseFloat(getComputedStyle(f.ownerDocument.documentElement).getPropertyValue('--ui-scale')); return z > 0 ? z : 1; };

  /** Where the frame is on the screen now, in px off its place; stops whatever moves it. */
  function take() {
    let p = at;
    if (anim) {
      try {
        const m = new DOMMatrixReadOnly(getComputedStyle(f).transform);
        p = land() ? m.m41 : m.m42;
      } catch { p = 0; }
      anim.cancel();
      anim = null;
    }
    sp?.stop(); sp = null;
    if (after) { clearTimeout(after.t); after = null; }
    return p;
  }
  function put(p, full) {
    at = p;
    f.style.transform = Math.abs(p) < 0.1 ? '' : move(p);
    const s = scrim();
    if (s) s.style.opacity = p > 0 ? String(Math.max(0, 1 - p / Math.max(1, full))) : '';
  }
  const clear = () => { at = 0; f.style.transform = ''; const s = scrim(); if (s) s.style.opacity = ''; };

  function enter() {
    const moving = Boolean(anim || sp || at);
    const p = take();
    clear();
    if (on.still() || typeof f.animate !== 'function') return;
    anim = f.animate([{ transform: moving ? move(p) : away() }, { transform: 'translate3d(0, 0, 0)' }],
      { duration: SHEET.inMs, easing: SHEET.inEase });
    // an animation stands at its start until a frame is drawn: that frame would show a sheet still below the screen
    if (!moving) anim.currentTime = SHEET.headMs;
    const mine = anim;
    // and it waits for the graphics chip, a second and more with software rendering: past this it runs without
    setTimeout(() => {
      const t = f.ownerDocument?.timeline?.currentTime;
      if (anim === mine && mine.pending && typeof t === 'number') mine.startTime = t - SHEET.headMs;
    }, SHEET.waitMs);
    setTimeout(() => { if (anim === mine) mine.finish?.(); }, 2 * SHEET.inMs);        // no frame at all: it stands
    anim.onfinish = () => { if (anim === mine) { anim = null; on.landed?.(); } };
  }

  function leave({ delay = 0 } = {}, done = () => {}) {
    if (drag) finish();                         // closed by Back or a key under the finger: it is nobody's any more
    const p = take();
    if (on.still() || typeof f.animate !== 'function') { clear(); done(); return; }
    anim = f.animate([{ transform: move(p) }, { transform: away() }],
      { duration: SHEET.outMs, easing: SHEET.outEase, delay, fill: 'both' });
    f.style.transform = '';
    at = 0;
    // a timer and not `finished`: a page in the background finishes nothing, and the panel must still unmount
    const mine = after = { t: 0 };
    mine.t = setTimeout(() => { if (after === mine) { after = null; anim?.cancel(); anim = null; done(); } }, SHEET.outMs + delay + 20);
  }

  function drop() { take(); clear(); if (drag) finish(); }

  // ---- the finger ------------------------------------------------------------------------------------------------
  /** Everything that scrolls between the finger and the frame stands at its start (nothing above to scroll to). */
  function atStart(el) {
    for (let p = el; p && p !== f.parentElement; p = p.parentElement) {
      if ((land() ? p.scrollLeft : p.scrollTop) > 0) return false;
      // a card with a drag of its own (the workshop's queue, a slider)
      if (p !== f && getComputedStyle(p).touchAction === 'none' && !p.matches(GRIP)) return false;
    }
    return true;
  }
  const point = (t) => (land() ? t.clientX : t.clientY);
  const cross = (t) => (land() ? t.clientY : t.clientX);
  const mine = (ev) => drag && [...ev.changedTouches].find((t) => t.identifier === drag.id);

  function start(ev) {
    if (drag || ev.touches.length !== 1 || !on.open() || !on.sheet()) return;
    const el = ev.target;
    const t = ev.changedTouches[0];
    const grip = el === f || Boolean(el.closest?.(GRIP));
    const flying = Boolean(anim || sp);
    if (!flying && !grip && el.closest?.(FIELD)) return;
    drag = { id: t.identifier, el, grip, a: point(t), b: cross(t), base: 0, full: 0, live: false, moved: false, log: [] };
    // a list that re-draws under the finger takes the touch's own element away: its events reach nobody else
    if (el !== f) for (const n of ['touchmove', 'touchend', 'touchcancel']) el.addEventListener(n, stray, { passive: false });
    if (flying) lift(point(t));                 // caught in the air: it stays under the finger
  }
  const stray = (ev) => { if (!f.contains(ev.target)) (ev.type === 'touchmove' ? go : end)(ev); };

  /** The sheet is the finger's from here on. */
  function lift(from) {
    const p = take();
    drag.live = true;
    drag.full = size();
    drag.k = 1 / zoom();
    drag.a = from;
    drag.base = p;
    put(p, drag.full);
    hold(true);
  }
  function go(ev) {
    const t = mine(ev);
    if (!t) return;
    if (!drag.live) {
      const d = point(t) - drag.a;
      const c = Math.abs(cross(t) - drag.b);
      if (Math.hypot(d, c) < SHEET.slop) return;
      if (!(Math.abs(d) > c * 1.2 && (drag.grip || (d > 0 && atStart(drag.el))))) { finish(); return; }
      lift(drag.a + Math.sign(d) * SHEET.slop);        // only the slop is lost, not the whole first step of a fast finger
      drag.moved = true;
    }
    if (ev.cancelable) ev.preventDefault();
    const raw = drag.base + (point(t) - drag.a) * drag.k;
    if (Math.abs(point(t) - drag.a) > SHEET.slop) drag.moved = true;
    drag.log.push([ev.timeStamp, point(t)]);
    if (drag.log.length > 12) drag.log.shift();
    put(pullOff(raw), drag.full);
  }
  /** px/s over the last 80 ms, 0 when the finger stood still before it let go. */
  function speed(ts) {
    const last = drag.log.at(-1);
    if (!last || ts - last[0] >= 80) return 0;
    // a busy phone hands the moves over far apart: then its last two still tell
    const b = last;
    const a = drag.log.find(([t]) => ts - t < 80 && t < b[0]) ?? drag.log.at(-2) ?? b;
    return b[0] > a[0] ? ((b[1] - a[1]) / (b[0] - a[0])) * 1000 : 0;
  }
  function finish() {
    if (drag.el !== f) for (const n of ['touchmove', 'touchend', 'touchcancel']) drag.el.removeEventListener(n, stray);
    if (drag.live) hold(false);
    drag = null;
  }
  function end(ev) {
    if (!mine(ev)) return;
    if (!drag.live) { finish(); return; }
    // a tap that only caught the sheet presses nothing, and never sends it away (the twin of the tap that opened it)
    if (ev.cancelable) ev.preventDefault();
    const v = ev.type === 'touchend' ? speed(ev.timeStamp) * drag.k : 0;
    const full = drag.full;
    const closes = ev.type === 'touchend' && drag.moved && flung(at, v, full);
    finish();
    const gone = () => { sp = null; dismiss(); };
    if (on.still()) { if (closes) { clear(); gone(); } else { clear(); on.landed?.(); } return; }
    let left = false;
    sp = spring({ from: at, to: closes ? full : 0, velocity: v,
      onFrame: (x) => {
        if (left) return;
        // off the screen is gone: no waiting for the spring's last pixels
        if (closes && x >= full - 1) { left = true; sp?.stop(); put(full, full); gone(); return; }
        put(x, full);
      },
      onRest: () => { if (!left && !closes) { sp = null; clear(); on.landed?.(); } } });
  }
  f.addEventListener('touchstart', start, { passive: true });
  f.addEventListener('touchmove', go, { passive: false });
  f.addEventListener('touchend', end, { passive: false });
  f.addEventListener('touchcancel', end, { passive: false });

  return { enter, leave, drop, get moving() { return Boolean(anim || sp || drag?.live); } };
}
