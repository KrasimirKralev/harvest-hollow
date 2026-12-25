// The Machine Shed (version 2, gameplay M3): four machines, each a card that says what one tap does NOW ("Harvests 24
// plots, plants 24 plots"), what it costs and, when it cannot, why; under it the next tier. The four brushes and the
// Farmhand live here too: everything that saves taps is in one place.
//
//   ui.panels.open('shed')                       the shed
//   ui.panels.open('shed', { machine: 'tractor' })   the same, that card first in view (a tap on the machine outside)
//
// The numbers are the rules' own views (shared/rules/actions/machines.js machineView: the plan the action runs), the
// sentences ui/machine-words.js. The code loads with the first opening (panels/index.js).
import { machineOf, MACHINES, isLive } from '../../../../shared/content/index.js';
import { machineView, nextTier } from '../../../../shared/rules/actions/machines.js';
import { levelOf } from '../../../../shared/rules/economy.js';
import { h, icon, svgIcon, fmt, createKit, pill, scrollBehavior } from './kit.js';
import { storeCards } from './model.js';
import { viewCtx } from './core.js';
import { I } from './intents.js';
import { useIntent, relicIcon } from './w4b-rules.js';
import { relicRows, localSaving } from './w4b.js';
import { pickerRows } from '../seeds.js';
import {
  machineName, machineAbout, reachText, tierText, runText, idleText, whyText, layoutText,
} from '../machine-words.js';
import { hasIcon } from '../../render/icons.js';
import { soilTotals } from '../../game/soil-brush.js';
import { nextRipe, inMinutes } from '../v2-news.js';
import { touchText, touchPlayer } from '../dom.js';
import { t, name as cname } from '../../i18n/index.js';

/** A view costs 2 to 9 ms on a full farm: while a partner's finger is down the cards are worked out this often at most. */
const REDRAW_MS = 400;
/** Ripening crops and finished batches change what a run would do with no action at all. */
const AGAIN_MS = 5000;
/** What a machine's picture stands for (icon ids of the art lane). */
const artOf = (id) => machineOf(id).model;

/** The Tractor's choice stays for the visit: 'same' | 'layout' | a crop. */
const choice = { mode: null, crop: null };

/** The arguments a run of machine `id` is sent with (the view is asked with the same ones). */
export function runArgs(id, pick = choice) {
  if (id === 'feedcart') return { buy: true };
  if (id !== 'tractor' || !pick.mode || pick.mode === 'same') return {};
  return { crop: pick.mode === 'layout' ? 'layout' : pick.crop };
}

/**
 * What the Tractor offers when the shed opens: the same again, or a crop when nothing on the farm remembers one (a farm
 * from before version 2 has plots nothing is noted for). Pure.
 */
export function firstMode(run) {
  return run && run.code === 'EMPTY' && run.idle > 0 ? 'crop' : 'same';
}

/** The chips of a run: what comes in or is started, [{ item, n }], most first, and where it goes ([def ids]). Pure. */
export function runChips(id, run, objects = {}) {
  if (!run || run.code) return { brings: [], starts: [], goes: [] };
  const by = (a, b) => b.n - a.n || (a.item < b.item ? -1 : 1);
  if (id === 'tractor') {
    return { brings: run.harvest.map((r) => ({ item: r.crop, n: r.units })).sort(by), starts: run.plant.map((r) => ({ item: r.crop, n: r.plots })).sort(by), goes: [] };
  }
  if (id === 'shaker') return { brings: run.fruit.map((r) => ({ item: r.item, n: r.units })).sort(by), starts: [], goes: [] };
  const goes = run.ids.map((x) => objects[x]?.def).filter(Boolean);
  if (id === 'foreman') {
    const n = new Map();
    const compost = run.rows.slice(0, run.n).reduce((q, r) => q + r.compost, 0);
    for (const r of run.rows) if (r.queue > 0) n.set(r.recipe, (n.get(r.recipe) ?? 0) + r.queue);
    return { brings: compost > 0 ? [{ item: 'compost', n: compost }] : [], starts: [...n].map(([item, q]) => ({ item, n: q })).sort(by), goes };
  }
  return { brings: [], starts: [], goes };
}

const CHIPS = 6;
function chipLine(label, rows) {
  if (!rows.length) return null;
  return h('div.pn-mach-chips', h('span.pn-mach-chips-l', label),
    ...rows.slice(0, CHIPS).map((r) => h('span.pn-mach-chip', { title: cname(r.item) }, icon(r.item, { size: 24, alt: cname(r.item) }), r.n ? `×${fmt(r.n)}` : null)),
    rows.length > CHIPS ? h('span.pn-mach-chip', t('v2-playui.more', { n: rows.length - CHIPS })) : null);
}

/** The farm is the show now: what waited for this sheet to close (a full collection, a mastery star) waits until the machine
 *  has said its words; the first run was hidden under two of them (QA r1 N-5). */
function showRun({ ui, view }) {
  ui.holdMoments(true, 'machine');
  const t0 = performance.now();
  const timer = setInterval(() => {
    const ms = performance.now() - t0;
    if (ms < 20_000 && (ms < 700 || view?.machineBusy)) return;
    clearInterval(timer);
    ui.holdMoments(false, 'machine');
  }, 200);
}

export const shedPanel = {
  mount(body, ctx) {
    const kit = createKit(ctx);
    const st = () => ctx.store.state;
    const box = h('div.pn-shed');
    body.append(box);
    /** The machine (and tier) bought at this sheet, last one: its card says so with a pop and shows where it stands. */
    let fresh = null;
    let asked = false;               // "A big purchase: Buy Tractor?" stood in between
    // told by the farm's event, not by the button: the button only hears that it was asked, and the first Tractor of a farm
    // with few coins, the one that matters, stood there without a word (QA r3 T3-8, while closing)
    ctx.on(ctx.store, 'fx', ({ ev, local } = {}) => {
      if (!local || ev?.e !== 'machineBought') return;
      fresh = { id: ev.id, tier: ev.tier, at: performance.now() + (asked ? 260 : 0) };       // the question slides away first
      asked = false;
      draw(true);
    });

    /** Every card's view, worked out once a draw: the buttons' gates read the same ones. */
    let views = new Map();
    const read = () => {
      const c = viewCtx(ctx.store);
      const out = new Map();
      for (const d of MACHINES.filter(isLive)) {
        let v = machineView(st(), d.id, c, runArgs(d.id));
        if (d.id === 'tractor' && v.run && choice.mode === null) {
          choice.mode = firstMode(v.run);
          if (choice.mode === 'crop') { choice.crop = firstCrop(); v = machineView(st(), d.id, c, runArgs(d.id)); }
        }
        out.set(d.id, v);
      }
      return out;
    };
    const crops = () => pickerRows(st(), choice.crop ?? ctx.controller?.tool?.crop ?? null).filter((r) => r.open);
    const firstCrop = () => crops()[0]?.id ?? null;

    function brushes() { return storeCards(st(), 'tools', { now: ctx.now(), pid: ctx.store.pid }).filter((c) => c.kind === 'tool'); }
    const hand = () => relicRows(st(), ctx.store.pid, ctx.now(), localSaving(ctx.store.pid)).find((r) => r.id === 'farmhand') ?? null;

    const draw = kit.memo(box, () => {
      views = read();
      return [[...views.values()], choice, brushes().map((b) => [b.id, b.code, b.owned]), hand(), levelOf(st()), soilTotals(st())];
    }, render);

    function render() {
      box.replaceChildren(
        h('p.pn-intro', t('v2-playui.shed.intro')),
        h('div.pn-machs', { role: 'list' }, ...[...views.values()].map(card)),
        soilCard(),
        h('h3.pn-h', t('v2-playui.shed.brushes')),
        h('div.pn-shed-rows', { role: 'list' }, ...brushes().map(brushRow)),
        handRow());
      kit.refresh();
    }

    // ---- a machine ------------------------------------------------------------------------------------------------
    function card(v) {
      const { id } = v;
      const locked = !v.tier && v.next?.code === 'LOCKED';
      const now = fresh?.id === id && fresh.tier === v.tier;
      // the card is drawn again by every tap on it: the hop goes on where it was, and is over after its time
      const since = now ? Math.round(performance.now() - fresh.at) : Infinity;
      return h(`section.pn-mach${v.tier ? '.owned' : ''}${locked ? '.locked' : ''}${since < 1500 ? '.fresh' : ''}`, { role: 'listitem', style: since < 1500 ? { '--since': `${-since}ms` } : null, dataset: { machine: id }, 'aria-label': machineName(id) },
        h('div.pn-mach-top', h('div.pn-mach-art', icon(artOf(id), { size: 72, alt: '' })),
          h('div.pn-mach-id', h('h3.pn-mach-name', machineName(id), v.tier ? pill(tierText(v.tier), 'pn-owned') : null),
            h('p.pn-mach-about', v.tier ? reachText(id, v.reach) : machineAbout(id)))),
        now && v.tier === 1 ? h('div.pn-mach-new', { role: 'status' }, h('span', t('v2-playui.shed.new')),
          h('button.btn.btn--sky.pn-sm', { type: 'button', dataset: { key: `see-${id}` },
            on: { click: () => { ctx.ui.panels.closeAll(); ctx.view?.yard?.show?.(id, { pop: true }); } } }, t('moments.showMe'))) : null,
        v.tier ? running(v) : null,
        v.next ? nextRow(v) : null);
    }

    function running(v) {
      const { id, run } = v;
      const chips = runChips(id, run, st().farm.objects);
      const says = runText(id, { ...run, coins: 0 });          // the coins stand on the button
      const idle = id === 'tractor' ? idleText(run) : null;
      const args = () => runArgs(id);
      const seen = () => views.get(id)?.run;
      const cost = run.coins > 0 && !run.code ? h('span.pn-cost', svgIcon('coin', 18), fmt(run.coins)) : null;
      return h('div.pn-mach-now',
        id === 'tractor' ? tractorChoice(v) : null,
        says ? h('p.pn-mach-says', says) : null,
        chipLine(t('v2-playui.shed.goes'), chips.goes.map((item) => ({ item }))),
        chipLine(t('v2-playui.shed.brings'), chips.brings), chipLine(t(id === 'tractor' ? 'v2-playui.shed.plants' : 'v2-playui.shed.starts'), chips.starts),
        idle && choice.mode === 'same' ? h('p.pn-mach-idle', idle) : null,
        h('div.pn-mach-acts',
          kit.button({ label: cost ? [t('v2-playui.shed.run'), ' ', cost] : t('v2-playui.shed.run'), cls: 'pn-mach-run', data: { run: id }, key: `run-${id}`,
            type: 'runMachine', args: () => I.runMachine(id, args()).args,
            hint: () => ({ text: why(id, seen()?.code) }),
            // the farm is where a machine is seen at work: this sheet and the Market under it make way
            after: (r) => { if (r && r.ok !== false) { showRun(ctx); ctx.ui.panels.closeAll(); } } }),
          id === 'tractor' ? layoutButton(v) : null));
    }

    /** Why it cannot run now; the Tractor says when it can ("Nothing is ripe yet · Ready in 33 min", QA r2 S-3). */
    function why(id, code) {
      const text = whyText(id, code, { crop: choice.mode === 'layout' ? 'layout' : undefined }) ?? '';
      const at = id === 'tractor' && code === 'NOT_READY' ? nextRipe(st(), ctx.now()) : null;
      return at > ctx.now() ? `${text} · ${t('hud.tip.readyIn', { d: inMinutes(at - ctx.now()) })}` : text;
    }

    function tractorChoice(v) {
      const set = (mode) => () => { choice.mode = mode; if (mode === 'crop' && !choice.crop) choice.crop = firstCrop(); draw(true); };
      const opt = (mode, label, off = null) => h('button.pn-seg-btn', { type: 'button', role: 'radio', 'aria-checked': String(choice.mode === mode),
        'aria-disabled': off ? 'true' : null, title: off, dataset: { key: `tractor-${mode}` }, on: { click: () => { if (!off) set(mode)(); } } }, label);
      const noLayout = !v.layout.can ? t('v2-playui.shed.layoutTier', { n: v.layout.tier }) : !v.layout.plots ? t('v2-rules.why.tractor.layout') : null;
      return h('div.pn-mach-pick',
        h('div.pn-seg', { role: 'radiogroup', 'aria-label': t('v2-playui.shed.plantWhat') },
          opt('same', t('v2-playui.shed.same')), opt('crop', t('v2-playui.shed.oneCrop')), opt('layout', t('v2-playui.shed.layout'), noLayout)),
        choice.mode === 'crop' ? h('div.pn-mach-crops', { role: 'radiogroup', 'aria-label': t('v2-playui.shed.oneCrop') }, ...crops().map((c) => h('button.pn-mach-crop', {
          type: 'button', role: 'radio', 'aria-checked': String(c.id === choice.crop), 'aria-label': cname(c.id), title: cname(c.id), dataset: { crop: c.id, key: `tractor-crop-${c.id}` },
          on: { click: () => { choice.crop = c.id; draw(true); } } }, icon(c.id, { size: 34, alt: '' })))) : null);
    }

    /** "Remember this layout": only from the tier that can, and only while it would change something. */
    function layoutButton(v) {
      if (!v.layout.can || (v.layout.plots && !v.layout.stale)) return null;
      return kit.button({ label: layoutText(), cls: 'btn--paper pn-sm', data: { layout: '1' }, key: 'tractor-remember',
        type: 'rememberLayout', args: {}, hint: () => ({ text: t('v2-rules.why.tractor.layout') }),
        after: (r) => { if (r && r.ok !== false) ctx.ui.toast(t('v2-playui.shed.remembered'), { kind: 'ok', icon: artOf('tractor') }); } });
    }

    function nextRow(v) {
      const { id, next } = v;
      const buy = I.buyMachine(id, next.coins);
      const price = h('span.pn-cost', svgIcon('coin', 18), fmt(next.coins));
      return h('div.pn-mach-next', h('div.pn-mach-next-t', h('b', v.tier ? tierText(next.tier) : t('v2-playui.shed.first')), h('span', reachText(id, next.reach))),
        kit.button({ label: v.tier ? price : [t('market.card.buy'), ' ', price], cls: v.tier ? 'btn--paper pn-sm' : 'pn-sm', type: buy.type, args: buy.args, data: { machineBuy: id }, key: `buy-${id}`, from: true,
          // the tier on the button and no other: a partner may have bought it since, and this sheet draws itself again later
          guard: () => nextTier(st(), id)?.tier !== next.tier && (draw(true), true),
          after: (r) => { asked = r?.ok === false; draw(true); },
          hint: () => ({ unlock: next.lvl, coins: Math.max(0, next.coins - st().farm.wallet.coins) }) }));
    }

    // ---- golden soil: the brush is on the farm, the card opens it -------------------------------------------------
    function soilCard() {
      const s = soilTotals(st());
      if (!s.plots) return null;
      const go = h('button.btn.pn-sm', { type: 'button', dataset: { soil: 'paint', key: 'soil-paint' }, on: { click: () => { if (ctx.controller.soil?.start()) ctx.ui.panels.closeAll(); } } },
        t('v2-playui.soil.paint'));
      return h(`section.pn-mach.pn-soil${s.open ? '' : '.locked'}`, { dataset: { machine: 'soil' }, 'aria-label': t('v2-playui.soil.name') },
        h('div.pn-mach-top', h('div.pn-mach-art', icon('golden_soil', { size: 72, alt: '' })),
          h('div.pn-mach-id', h('h3.pn-mach-name', t('v2-playui.soil.name')), h('p.pn-mach-about', t('v2-playui.soil.about')))),
        h('div.pn-mach-next', h('div.pn-mach-next-t', h('b', t('v2-playui.soil.state', { layers: s.layers, all: s.all })),
          s.open && s.next ? h('span.pn-cost', svgIcon('coin', 16), t(s.mixed ? 'v2-playui.soil.eachFrom' : 'v2-playui.soil.each', { coins: fmt(s.next.coins) })) : null,
          s.open ? null : h('span', t('v2-playui.soil.from', { n: s.unlock }))),
        s.open && s.next ? go : null));
    }

    // ---- the brushes and the Farmhand -----------------------------------------------------------------------------
    function brushRow(c) {
      const locked = c.code === 'LOCKED';
      const use = () => { ctx.controller.setTool(c.id); ctx.ui.panels.closeAll(); };
      return h(`div.pn-shed-row${locked ? '.locked' : ''}`, { role: 'listitem', dataset: { brush: c.id } }, icon(c.icon, { size: 44, alt: '' }),
        h('div.pn-shed-row-t', h('b', c.name), h('span', touchText(c.text, touchPlayer(ctx.controller)))),
        c.owned ? h('span.pn-act', h('button.btn.btn--sky.pn-sm', { type: 'button', dataset: { key: `use-${c.id}` }, on: { click: use } }, t('v2-playui.shed.take')))
          : kit.button({ label: h('span.pn-cost', svgIcon('coin', 18), fmt(c.price.coins)), cls: 'pn-sm', type: 'buyTool', args: { tool: c.id }, key: `brush-${c.id}`, from: true,
            hint: () => ({ unlock: c.unlock, coins: Math.max(0, c.price.coins - st().farm.wallet.coins) }) }));
    }

    function handRow() {
      const r = hand();
      if (!r) return null;
      const art = relicIcon('farmhand', hasIcon);
      const use = useIntent('farmhand');
      return h('div', h('h3.pn-h', r.name),
        h('div.pn-shed-rows', h(`div.pn-shed-row${r.code === 'LOCKED' ? '.locked' : ''}`, { dataset: { relic: 'farmhand' } }, icon(art.id, { size: 44, alt: '' }),
          h('div.pn-shed-row-t', h('span', touchText(r.text, touchPlayer(ctx.controller)))),
          r.owned && use ? kit.button({ label: r.used ? t('market.relic.usedToday') : t('market.relic.useToday'), cls: 'btn--sky pn-sm', type: use.type, args: use.args, key: 'farmhand',
            hint: { texts: { COOLDOWN: t('market.relic.tomorrow'), NOT_READY: t('market.relic.noneToTend') } }, after: (res) => { if (res && res.ok !== false) ctx.ui.panels.closeAll(); } })
            : h('span.pn-act', h('button.btn.btn--sky.pn-sm', { type: 'button', dataset: { key: 'farmhand-shop' }, on: { click: () => ctx.open('market', { tab: 'acorn', focus: 'farmhand' }) } },
              svgIcon('acorn', 18), fmt(r.acorns))))));
    }

    // ---- drawing --------------------------------------------------------------------------------------------------
    let at = 0;
    let wait = null;
    const soon = () => {
      const left = REDRAW_MS - (Date.now() - at);
      if (left > 0) { wait ??= setTimeout(() => { wait = null; soon(); }, left); return; }
      at = Date.now();
      draw();
      kit.refresh();
    };
    draw();
    at = Date.now();
    ctx.every(AGAIN_MS, soon);
    const want = ctx.args?.machine;
    if (want) requestAnimationFrame(() => {
      const el = box.querySelector(`[data-machine="${CSS.escape(String(want))}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
      el.classList.add('pn-focus-ring');
      setTimeout(() => el.classList.remove('pn-focus-ring'), 2000);
    });
    return { update: soon, destroy() { clearTimeout(wait); } };
  },
};
