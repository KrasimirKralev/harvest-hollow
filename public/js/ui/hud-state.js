// What stands in the HUD right now, as classes on #hud (v2, moments lane). The layout rules used to ask with `:has()`
// (`#hud:has(.buffs > *) .bench-chip {...}`): a browser answers such a rule again whenever anything in the HUD changes, so
// every digit of the coin counter restyled some forty elements, 5 to 11 ms of a phone's frame. A class asks once.
//
//   hudFlags(q) -> { 'has-banner': bool, ... }   pure; q(selector) -> is there such an element
//   watchHud(hud, pointers) -> stop              keeps the classes true, in the task of the change (before the next paint)
//
// New rule that depends on what the HUD holds? Add a flag here, never a `:has()` on #hud or anything above it
// (test/v2-moments.hud-state.test.js).

export const HUD_FLAGS = Object.freeze({
  'has-banner': '#banners > :not(.banner-more)',
  'has-buffs': '.buffs > *',
  'has-duel': '#hud > .lg-duel-chip:not([hidden])',
  'has-stroke': '.stroke-chip:not(.hammer-hint):not([hidden])',
  'has-mode': '.mode-chip:not([hidden])',
  'has-undo': '.hud-chips > .undo-chip:not([hidden])',
  'has-hint': '.hammer-hint:not([hidden])',
});

const LISTS = '#hud, #banners, .buffs, .toasts, .hud-right, .hx-dock, #pointers';

export function hudFlags(q) {
  const out = {};
  for (const [k, sel] of Object.entries(HUD_FLAGS)) out[k] = Boolean(q(sel));
  return out;
}

export function watchHud(hud, pointers = null) {
  if (!hud || typeof MutationObserver !== 'function') return () => {};
  const set = (el, cls, on) => { if (el && el.classList.contains(cls) !== on) el.classList.toggle(cls, on); };
  function read() {
    const flags = hudFlags((sel) => hud.querySelector(sel));
    for (const [k, on] of Object.entries(flags)) set(hud, k, on);
    // the coach's arrow at a button waits for the line over the bar: it stood on the first tally (QA r2 S-7)
    set(pointers, 'under-stroke', flags['has-stroke']);
    set(hud.querySelector('.hud-right'), 'has-pill', Boolean(hud.querySelector('.hud-right > .hx-dock .hx-pill:not([hidden])')));
    set(hud.querySelector('.hud-gear'), 'has-menu', Boolean(hud.querySelector('.hud-gear .edge-menu:not([hidden])')));
    // a partner's pointer on the farm goes under the toasts, one that shows a button stays above them
    set(pointers, 'under-toasts', !pointers?.querySelector(':scope > .pointer.ui') && Boolean(hud.querySelector('.toasts > *')));
  }
  const mo = new MutationObserver((list) => {
    // digits come and go in a stroke: only `hidden` and the lists asked about above say something about the layout
    if (list.some((m) => m.type === 'attributes' || m.target.matches?.(LISTS))) read();
  });
  mo.observe(hud, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  if (pointers) mo.observe(pointers, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  read();
  return () => mo.disconnect();
}
