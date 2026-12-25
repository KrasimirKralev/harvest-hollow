// The golden soil brush (version 2, M5; rules: shared/rules/actions/farming.js `enrichSoil`, `soilPlan`): a mode of the
// Hand, like the matchmaker (pairing.js). A finger dragged over plots gathers them and the price runs with it; the finger
// off the farm sends ONE action, so a big stroke is asked about once. A tap is a stroke of one plot, a drag that starts
// off the plots still moves the map. A second finger, Esc or another tool lets go of the stroke and nothing is paid.
//
//   createSoilBrush({ store, view, toast, perform }) -> brush
//     brush.start() -> boolean      false: not yet (said in a toast) / brush.cancel()
//     brush.begin(p) -> boolean     a press on pick p; false = not a plot (the caller pans) / move(p) -> more plots? /
//                                   lift(cancelled)
//     brush.active / painting / text
//     brush.on('soil', fn)          { active, painting, n, coins, short, text } (game/mode-chip.js)
//   soilTotals(state) -> { plots, layers, all, next: { tier, coins, .. } | null, mixed, open, unlock }   the shed's card (pure;
//                        next: the cheapest layer that can be laid, mixed: some plots' next one costs more)
import { GROWTH } from '../../../shared/content/index.js';
import { ACTIONS } from '../../../shared/rules/index.js';
import { soilNext, soilPlan } from '../../../shared/rules/actions/farming.js';
import { levelOf } from '../../../shared/rules/economy.js';
import { tileOwner } from '../../../shared/rules/grid.js';
import { createStroke } from './stroke.js';
import { t } from '../i18n/index.js';

const GOLD = '#FFC83D';
/** How long a painted plot takes no next layer (a layer is 4,000, 12,000, 40,000: each is a decision of its own). */
export const WET_MS = 900;
const isPlot = (o) => o?.def === 'plot';

/** The farm's plots and their golden soil: the layers laid of all there can be, the cheapest next one. Pure. */
export function soilTotals(state) {
  const plots = Object.values(state.farm.objects).filter(isPlot);
  const next = plots.map(soilNext).filter(Boolean).sort((a, b) => a.tier - b.tier);
  return { plots: plots.length, layers: plots.reduce((n, o) => n + (o.soil ?? 0), 0), all: plots.length * GROWTH.soil.tiers.length,
    next: next[0] ?? null, mixed: next.length > 0 && next[0].tier !== next.at(-1).tier, unlock: GROWTH.soil.tiers[0].unlock, open: levelOf(state) >= GROWTH.soil.tiers[0].unlock };
}

/** `hand`: called as the brush is taken up: whatever else holds the input (the Hammer, a rod, the matchmaker) lets go. */
export function createSoilBrush({ store, view, toast = () => {}, perform, hand = () => {}, now = () => performance.now() }) {
  const listeners = new Set();
  let active = false;
  let path = null;                 // the stroke under the finger
  let ids = [];                    // its plots, in the order they were crossed
  const tiles = new Map();         // id -> [x, z]: the gold under the finger
  // plots just painted, and when: the second tap of a double tap is no second, dearer layer (QA r1 T-3)
  const laid = new Map();
  const wet = (id) => now() - (laid.get(id) ?? -Infinity) < WET_MS;

  const plan = () => soilPlan(store.state, ids);
  function news() {
    const p = path ? plan() : { ok: [], coins: 0, code: null };
    const wants = path ? ids.filter((id) => soilNext(store.state.farm.objects[id])).length : 0;
    const short = wants > p.ok.length;
    let text = '';
    if (path && p.ok.length) text = t(short ? 'v2-playui.soil.short' : 'v2-playui.soil.stroke', { n: p.ok.length, coins: p.coins });
    else if (path && ids.length) text = t(p.code === 'LOCKED' ? 'v2-playui.soil.locked' : p.code === 'NO_COINS' ? 'v2-playui.soil.noCoins' : 'v2-playui.soil.golden');
    else if (active) {
      const { next, mixed } = soilTotals(store.state);
      text = next ? t(mixed ? 'v2-playui.soil.hintFrom' : 'v2-playui.soil.hint', { coins: next.coins }) : t('v2-playui.soil.allGolden');
    }
    return { active, painting: Boolean(path), n: p.ok.length, coins: p.coins, short, text };
  }
  function glow() { view.highlight?.([...tiles.values()], tiles.size ? GOLD : null); }
  let said = '';
  function emit() {
    glow();
    const n = news();
    said = n.text;
    for (const fn of [...listeners]) { try { fn(n); } catch (err) { console.error('soil listener failed', err); } }
  }

  function start() {
    if (!store.ready) return false;
    const { open, unlock } = soilTotals(store.state);
    if (!open) { toast(t('v2-playui.soil.from', { n: unlock }), {}); return false; }
    hand();
    active = true;
    drop();
    emit();
    return true;
  }
  function drop() { path = null; ids = []; tiles.clear(); }
  function cancel() {
    if (!active) return;
    active = false;
    drop();
    emit();
  }

  function cover(x, z) {
    let more = false;
    for (const [tx, tz] of path.to(x, z)) {
      const id = tileOwner(store.state, tx, tz);
      if (!id || tiles.has(id) || !isPlot(store.state.farm.objects[id]) || wet(id)) continue;
      ids.push(id);
      tiles.set(id, [tx, tz]);
      more = true;
    }
    return more;
  }
  /**
   * The tile a pick means to the brush: the plot itself, else the ground under it. A roof's box reaches over the plots
   * behind it and a scarecrow stands among them: the brush only knows plots.
   */
  function tileOf(p) {
    const o = p?.kind === 'object' ? store.state.farm.objects[p.id] : null;
    if (isPlot(o)) return [o.x, o.z];
    return Number.isFinite(p?.px) && Number.isFinite(p?.pz) ? [Math.floor(p.px), Math.floor(p.pz)] : null;
  }
  function begin(p) {
    if (!active || !store.ready) return false;
    const at = tileOf(p);
    if (!at || !isPlot(store.state.farm.objects[tileOwner(store.state, ...at)])) return false;
    drop();
    path = createStroke();
    cover(...at);
    emit();
    return true;
  }
  /** A pick on the way; true when it brought plots the stroke did not have. */
  function move(p) {
    const at = path ? tileOf(p) : null;
    if (!at || !cover(...at)) return false;
    emit();
    return true;
  }
  /** The finger is off the farm: one action for all of it (a big spend is asked about there), or nothing. */
  function lift(cancelled = false) {
    if (!path) return null;
    const send = ids;
    const p = plan();
    drop();
    emit();
    if (cancelled || !send.length) return null;
    if (!p.ok.length) {
      toast(p.code === 'ALREADY_DONE' ? t('v2-playui.soil.golden') : p.code, { type: 'enrichSoil', args: { ids: send } });
      return null;
    }
    // only the plots the price stood for: the coins a partner earns meanwhile never paint more than was shown
    const r = perform('enrichSoil', { ids: p.ok, ...(ACTIONS.enrichSoil?.schema?.max ? { max: p.coins } : {}) });
    if (r?.ok) for (const id of p.ok) laid.set(id, now());
    return r;
  }

  // a layer just laid (here, by the partner, or after the question) changes what the next one costs
  store.on?.('change', () => { if (active && !path && news().text !== said) emit(); });

  return {
    start, cancel, begin, move, lift,
    get active() { return active; },
    get painting() { return path !== null; },
    get text() { return news().text; },
    refresh: glow,
    on(name, fn) { if (name !== 'soil') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
  };
}
