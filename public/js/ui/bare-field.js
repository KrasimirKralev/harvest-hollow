// A bare field, and nobody does anything (version 2, lane first): after a while a small paper button stands on the middle
// of it, "Plant all 14", and a tap opens the seeds (playui's strip for every bare plot; before that lane is in, the
// picker on the plot under the button). It asks once in a while and never nags: any touch sends it away for a minute, it
// waits while Grandma speaks, a panel is up, a piece is being placed or the field is out of sight. Loaded after the farm
// is playable (ui/index.js).
//
//   bareField(state) -> { n, id } | null    the farm's bare plots (more than half of the field, three at least) and the
//                                           one nearest its middle. The count is the seed strip's own (every bare plot, the
//                                           glasshouse's too: seed-picks.js barePlots); the button stands on the field. Pure.
//   createBareField(S, { idleMs, againMs }) -> { look(), hide(), shown }
import { h, icon } from './dom.js';
import { midPlot, coachVisible } from './tutorial.js';
import { beat } from './beat.js';
import { t, onLang } from '../i18n/index.js';

/** Quiet this long before it asks; and, once sent away, this long again. */
export const IDLE = Object.freeze({ idleMs: 9000, againMs: 60_000 });

export function bareField(state) {
  let all = 0;
  let n = 0;
  for (const o of Object.values(state?.farm?.objects ?? {})) {
    if (o.def !== 'plot') continue;
    all++;
    if (!o.crop) n++;
  }
  if (n < 3 || n * 2 <= all) return null;
  const id = midPlot(state, (o) => !o.crop && o.gh === undefined);
  return id ? { n, id } : null;
}

export function createBareField(S, { idleMs = IDLE.idleMs, againMs = IDLE.againMs } = {}) {
  const { store, view, controller, ui } = S;
  const host = document.getElementById('hud');
  if (!host) return null;
  const words = h('span');
  const el = h('button.field-hint', { type: 'button', hidden: true, on: { click: () => {
    const at = bareField(store.state);
    hide();
    if (!at) return;
    if (typeof ui.openPlant === 'function') { ui.openPlant({ all: true }); return; }
    const o = store.state.farm.objects[at.id];
    S.seeds?.open?.({ id: at.id, x: o.x, z: o.z });
  } } }, icon('seed_bag', { size: 28, alt: '' }), words);
  host.append(el);
  let touchedAt = performance.now();
  let askAt = 0;                       // not before: a minute after it was sent away
  let shown = null;
  let place = '';
  const hide = () => {
    if (!shown) return;
    shown = null;
    el.hidden = true;
    askAt = performance.now() + againMs;
  };
  const busy = () => controller.fingerDown || controller.tool?.build || (controller.tool?.id ?? 'hand') !== 'hand' || controller.fishing?.active || controller.interior?.inside || controller.riding === true
    || ui.panels?.top?.() || coachVisible() || S.tutorial?.active?.() || document.hidden
    || ['celebrating', 'hud-hidden', 'tray-open'].some((c) => document.body.classList.contains(c))
    || document.querySelector('.seed-pop:not([hidden])');
  /** The button's place on the middle bare plot, or null when that is under the bars or off the screen. */
  function spot(id) {
    const o = store.state.farm.objects[id];
    const s = o && view.toScreen(o.x + 0.5, o.z + 0.5, 0.4);
    if (!s?.visible) return null;
    const ins = view.insets ?? { top: 60, right: 90, bottom: 110, left: 0 };
    return s.x > (ins.left || 0) + 70 && s.x < innerWidth - (ins.right || 0) - 30 && s.y > ins.top + 40 && s.y < innerHeight - ins.bottom - 20 ? s : null;
  }
  function look() {
    const now = performance.now();
    if (!store.state || (!shown && (now - touchedAt < idleMs || now < askAt))) return;
    if (busy()) { if (shown) hide(); return; }
    const at = bareField(store.state);
    const s = at && spot(at.id);
    if (!s) { hide(); return; }
    const text = t('first.bare.plantAll', { n: at.n });
    if (words.textContent !== text) words.textContent = text;
    const z = (host.getBoundingClientRect().width || innerWidth) / (host.offsetWidth || innerWidth);
    const tf = `translate3d(${Math.round(s.x / z)}px, ${Math.round(s.y / z)}px, 0) translate(-50%, -100%)`;
    if (tf !== place) { place = tf; el.style.transform = tf; }
    if (!shown) { shown = at; el.hidden = false; }
  }
  // any touch, wheel or key is the farmer doing something; the button's own tap is its click
  const awake = (e) => { touchedAt = performance.now(); if (!el.contains(e.target)) hide(); };
  for (const type of ['pointerdown', 'wheel', 'keydown']) addEventListener(type, awake, { capture: true, passive: true });
  onLang(() => { if (shown) look(); });
  const draw = beat.on({ store, topics: ['objects'], draw: look, priority: 3 });
  const timer = setInterval(() => { if (shown || (performance.now() - touchedAt >= idleMs && performance.now() >= askAt)) draw.soon(); }, 1000);
  timer?.unref?.();
  return { look, hide, el, get shown() { return Boolean(shown); } };
}
