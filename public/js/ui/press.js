// One pressed look for everything a finger can press (v2, S10): it gives under the finger within a frame, long before the
// lift that makes a click. iOS shows no :active without help, and every sheet had its own or none.
//
//   attachPress(root = document, { timers, now }) -> { release() }
//       the nearest pressable under a pointer gets `data-down` until the finger lifts, leaves or starts a scroll, then
//       `data-up` while it springs back (css/feel.css, "press"). A quick tap holds the look for PRESS.minMs: a press of
//       one frame would never be seen. The sound of a press is game/feedback.js's, at the same moment.
//   pressable(el) -> Element | null   what a press on `el` presses. Pure.
export const PRESS = Object.freeze({ minMs: 70, upMs: 320, slop: 10 });

// what answers a click, and the cards that open something (feel.css F5's list)
const SEL = 'button, summary, a[href], label, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="switch"], [role="radio"], '
  + '[role="checkbox"], .pn-order, .pn-order-row, .goal';
const DEAD = ':disabled, [aria-disabled="true"], .inert, [data-nopress]';

export function pressable(el) {
  const b = el?.closest?.(SEL);
  if (!b || b.matches(DEAD)) return null;
  // a line of words that is a label, or a link inside a sentence, does not jump
  if (b.tagName === 'LABEL' && !b.querySelector('input, [role="switch"]')) return null;
  if (b.tagName === 'A' && !b.matches('.btn, [role]')) return null;
  return b;
}

export function attachPress(root = document, { timers = globalThis, now = () => performance.now() } = {}) {
  let down = null;                 // { el, id, x, y, at }
  const ups = new Map();           // el -> its timer

  function settle(el) {
    timers.clearTimeout(ups.get(el));
    ups.delete(el);
    el.removeAttribute('data-up');
  }
  function up(el) {
    el.removeAttribute('data-down');
    el.setAttribute('data-up', '');
    ups.set(el, timers.setTimeout(() => settle(el), PRESS.upMs));
  }
  function release(quick = false) {
    if (!down) return;
    const { el, at } = down;
    down = null;
    const left = PRESS.minMs - (now() - at);
    timers.clearTimeout(ups.get(el));
    if (left > 0 && !quick) ups.set(el, timers.setTimeout(() => up(el), left));
    else up(el);
  }
  const mine = (ev) => down && (ev.pointerId === undefined || ev.pointerId === down.id);

  const listen = (type, fn) => root.addEventListener(type, fn, { capture: true, passive: true });
  listen('pointerdown', (ev) => {
    if (down) release(true);
    if (ev.button > 0 || ev.isPrimary === false) return;
    const el = pressable(ev.target);
    if (!el) return;
    if (ups.has(el)) settle(el);
    el.setAttribute('data-down', '');
    down = { el, id: ev.pointerId, x: ev.clientX, y: ev.clientY, at: now() };
  });
  listen('pointermove', (ev) => { if (mine(ev) && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > PRESS.slop) release(true); });
  listen('pointerup', (ev) => { if (mine(ev)) release(); });
  listen('pointercancel', (ev) => { if (mine(ev)) release(true); });
  listen('dragstart', () => release(true));
  // the list under the finger moved, or the page went away: nothing is pressed
  listen('scroll', (ev) => { if (down && (ev.target === root || ev.target.contains?.(down.el))) release(true); });
  root.addEventListener('visibilitychange', () => { if (root.hidden) release(true); });
  return { release };
}
