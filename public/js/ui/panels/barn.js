// The Barn (GDD §3.6, §7.3, §6.3; version 2, gameplay M4): one shared store, its capacity (goods only: the supplies stand
// on a shelf of their own and take no room), the next upgrade with the way to what it still misses ("Make 2 Wooden
// Crates"), "Tidy up" (panels/tidy.js), and every stack on one line: what there is, what one sells for, how many stay. A
// tap on "Keep" opens the stack's own settings: the number with a slider, "Sell the rest by itself" and "Animal feed".
// Opened by the barn pill and I. A sale by hand happens at the Market (Sell opens it on that stack).
import { defOf, live, classMembers, SAFETY, AUTO_SALE } from '../../../../shared/content/index.js';
import { barnUpgradePlan } from '../../../../shared/rules/actions/storage.js';
import { autoOf, claimsOf, tidyOf, autoView } from '../../../../shared/rules/auto-sale.js';
import { h, icon, svgIcon, fmt, createKit, bar, chip, empty, pill, who, fill, tParts, phoneTitle, placeTitle, listRole } from './kit.js';
import { createShelf } from './shelf.js';
import { barnView, keepOf, noFeedText } from './model.js';
import { has } from './core.js';
import { I, actUndoable } from './intents.js';
import { tidyPlan } from './tidy-plan.js';
import { ruleText, ruleSells, ruleWaits } from '../machine-words.js';
import { t, N, Q, getters, name as cname } from '../../i18n/index.js';

const STATUS_TEXT = getters({
  ok: () => t('market.barn.status.ok'),
  near: () => t('market.barn.status.near'),
  overflow: () => t('market.barn.status.overflow'),
  full: () => t('market.barn.status.full'),
});

/**
 * The kinds a filter is offered for: those with goods in the Barn, and none at all under two (a new farm's Barn opened
 * with six zeros). Pure.
 */
export function filterKinds(groups, stacks) {
  const n = (id) => stacks.filter((s) => !s.supply && s.group === id).reduce((a, s) => a + s.n, 0);
  const out = groups.map((g) => ({ id: g.id, label: g.label, n: n(g.id) })).filter((g) => g.n > 0);
  return out.length > 1 ? out : [];
}

/** How far a stack's "Keep" slider goes and its step: past what there is, in steps a thumb can hit. Pure. */
export function keepScale(have, n) {
  const top = Math.max(20, have, n);
  const step = top > 400 ? 20 : top > 150 ? 10 : top > 40 ? 5 : 1;
  return { max: Math.min(SAFETY.keep.max, Math.ceil(top / step) * step), step };
}

/**
 * What a new number `n` for `item` sends: the rule "keep n, sell the rest" when it is on, and Keep N when that is what
 * the farmers use (or neither is set yet). [{ type, args }] in order, only what changes. Pure.
 */
export function keepActs(state, item, n) {
  const v = Math.max(0, Math.min(SAFETY.keep.max, Math.trunc(n) || 0));
  const rule = autoOf(state, item);
  const kept = keepOf(state, item);
  const out = [];
  if (rule && rule.n !== v) out.push(I.setKeep(item, v));
  if ((!rule || kept.n > 0) && kept.n !== v) out.push(I.keep(item, v));
  return out;
}

export const barnPanel = {
  title: (args, state) => (state ? phoneTitle('market.barn.title', 'market.barn.titleBare', { used: barnView(state).used, cap: barnView(state).cap })
    : t('market.barn.titleBare')),
  icon: 'barn',
  size: 'wide',
  hotkey: 'i',
  dock: { get label() { return t('market.barn.titleBare'); }, icon: 'barn', order: 3, get hint() { return t('market.barn.dockHint'); } },
  // noFeed: the "Animal feed" switch must show its new state at once (it re-rendered only on some other change);
  // objects: a crate queued in the Sawmill is "on the way" on the upgrade's card
  topics: ['inventory', 'overflow', 'wallet', 'keep', 'auto', 'noFeed', 'trash', 'barn', 'xp', 'objects', 'orders', 'folk'],
  mount(body, ctx) {
    const kit = createKit(ctx);
    let filter = ctx.args.filter || 'all';
    const toast = (text, o) => ctx.ui?.toast?.(text, o);     // the Undo line of a feed / keep change
    const head = h('div.pn-barnhead');
    const chips = h('div.pn-filters', { role: 'tablist', 'aria-label': t('market.barn.filter'),
      on: { keydown: (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const tabs = [...chips.querySelectorAll('[role="tab"]')];
        const i = tabs.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length].click();
      } } });
    const list = h('div.pn-barnlist', { role: 'list' });
    const shelf = createShelf(list);
    const supHead = h('div.pn-suphead');
    const supplies = h('div.pn-barnlist.pn-supplies', { role: 'list' });
    const trash = h('div.pn-trash');
    body.append(head, chips, list, supHead, supplies, trash);

    const open = new Set(ctx.args.item ? [ctx.args.item] : []);
    const plan = (st) => tidyPlan(st, ctx.now(), ctx.store.pid);
    const update = kit.memo(body, () => {
      const st = ctx.store.state;
      return [filter, barnView(st, ctx.now()), barnUpgradePlan(st), st.farm.trash, st.farm.surplus ?? null, st.farm.auto ?? null, plan(st), ctx.store.pid, [...open]];
    }, render);

    function render() {
      const st = ctx.store.state;
      const v = barnView(st, ctx.now());
      ctx.ui.panels.retitle('barn');
      renderHead(st, v);
      const kinds = filterKinds(v.groups, v.stacks);
      if (filter !== 'all' && !kinds.some((g) => g.id === filter)) filter = 'all';
      // filter tabs: aria-selected only (aria-pressed is not allowed on a tab). Kinds with nothing in them are not offered
      chips.hidden = !kinds.length;
      chips.replaceChildren(...(kinds.length ? [{ id: 'all', label: t('market.barn.all'), n: v.used }, ...kinds] : []).map((g) => h('button.pn-chipbtn', {
        type: 'button', role: 'tab', 'aria-selected': String(filter === g.id), tabindex: filter === g.id ? '0' : '-1',
        dataset: { key: `filter-${g.id}` }, on: { click: () => {
          const kb = chips.contains(document.activeElement);
          filter = g.id;
          update();
          if (kb) chips.querySelector(`[data-key="filter-${g.id}"]`)?.focus();
        } },
      }, `${g.label} `, h('b', fmt(g.n)))));
      const goods = v.stacks.filter((s) => !s.supply && (filter === 'all' || s.group === filter));
      const shelfOf = v.stacks.filter((s) => s.supply);
      const cell = (s) => ({ key: s.id, sig: JSON.stringify([s, keepOf(st, s.id), autoOf(st, s.id), open.has(s.id), open.has(s.id) ? claimsOf(st, s.id) : 0,
        st.players[keepOf(st, s.id).by]?.name]), make: () => row(st, s) });
      // a crate, not the barn: the barn glyph wears a red ✕ and read as an error (feel#15)
      // one switch or one sale changes one row: the others keep their elements (v2, glitch 12)
      shelf.fill(!goods.length ? [{ key: `empty-${filter}`, sig: '', make: () => empty(t('market.barn.empty'), 'crate') }] : goods.map(cell), { first: 10 });
      supHead.hidden = supplies.hidden = !shelfOf.length;
      fill(supHead, h('h3.pn-h', t('v2-playui.barn.supplies')), h('span', t('v2-playui.barn.noRoom')));
      supplies.replaceChildren(...shelfOf.map((s) => row(st, s)));
      // a list only with rows in it (QA r1 P-19: an empty Barn was an axe-critical list with no item)
      listRole(list);
      listRole(supplies);
      renderTrash(st);
      kit.refresh();
    }

    function renderHead(st, v) {
      const pct = v.cap ? v.used / v.cap : 0;
      fill(head,
        h('div.pn-cap',
          h('div.pn-cap-main',
            h('div.pn-cap-line', h('b.pn-cap-n', `${fmt(v.used)} / ${fmt(v.cap)}`), h('span', t('v2-playui.barn.goods')),
              v.over > 0 ? pill(t('market.barn.inOverflow', { n: v.over }), 'pn-warn') : null),
            bar(Math.min(1, pct), null, v.status === 'ok' ? 'pn-go' : v.status === 'near' ? '' : 'pn-over', t('market.barn.spaceAria', { used: v.used, cap: v.cap })),
            h(`p.pn-cap-status.${v.status}`, STATUS_TEXT[v.status]))),
        tidyTile(st, v),
        upgradeCard(st, v),
        surplusUndo(st));
    }

    /** "Tidy up": what would go and for how much, before anything is sold (panels/tidy.js). */
    function tidyTile(st, v) {
      if (!ctx.ui.panels.has('tidy')) return null;
      const p = plan(st);
      const rules = autoView(st, ctx.now(), ctx.store.pid).length;
      if (p.units < 10 && !rules) return null;
      const urgent = v.status !== 'ok' && p.units > 0;
      return h(`button.pn-tile.pn-tidytile${urgent ? '.urgent' : ''}`, { type: 'button', 'data-sfx': 'own', dataset: { open: 'tidy', key: 'tidy-tile' }, on: { click: () => ctx.open('tidy') } },
        svgIcon('coin', 34),
        h('span.pn-tile-t', h('b', t('v2-playui.tidy.title')), h('span', p.units ? t('v2-playui.tidy.offer', { n: p.units, coins: p.coins }) : t('v2-playui.tidy.rulesN', { n: rules }))),
        h('span.pn-tile-go', { 'aria-hidden': 'true' }, '›'));
    }

    // ---- the next upgrade ---------------------------------------------------------------------------------------------
    function upgradeCard(st, v) {
      const p = barnUpgradePlan(st);
      if (!p) return h('div.pn-upgrade', h('div.pn-upgrade-text', h('b', t('market.barn.biggest')), h('span', t('market.barn.later'))));
      const all = ctx.ui?.panels?.has('barnUpgrades') ? h('button.pn-chipbtn', { type: 'button', 'data-sfx': 'own', 'aria-label': t('market.barn.every'), title: t('market.barn.every'),
        dataset: { key: 'barn-ladder' }, on: { click: () => ctx.open('barnUpgrades') } }, t('v2-playui.barn.all')) : null;
      const locked = p.code === 'LOCKED';
      const need = locked ? null : makeButton(p) ?? comingRow(p);
      return h('div.pn-upgrade',
        h('div.pn-upgrade-text', h('b', t('v2-playui.barn.upgrade', { n: p.n, add: p.capacity - v.cap })), all),
        h('div.pn-upgrade-cost', h('span.pn-cost', svgIcon('coin', 20), h('b', fmt(p.coins))),
          ...p.goods.map((g) => chip(g.item, { have: g.have, need: g.need, size: 28 }))),
        need ?? kit.button({ label: t('market.barn.upgradeBtn'), glyph: 'hammer', ...lazyI(() => I.barnUpgrade()), data: { upgrade: 'barn' },
          gate: () => {
            const nx = barnUpgradePlan(ctx.store.state);
            if (!nx) return { code: 'ALREADY_DONE', hint: { done: t('market.barn.maxNow') } };
            if (nx.code === 'LOCKED') return { code: 'LOCKED', hint: { text: t('market.barn.ollieFrom', { n: nx.unlock }) } };
            if (nx.code === 'NO_COINS') return { code: 'NO_COINS', hint: { coins: nx.coins - ctx.store.state.farm.wallet.coins } };
            if (nx.code === 'NO_ITEMS') {
              const g = nx.goods.find((x) => x.missing > 0);
              return { code: 'NO_ITEMS', hint: { missing: [g, ...nx.goods.filter((x) => x !== g && x.missing > 0)].map((x) => ({ item: x.item, n: x.missing })) } };
            }
            return null;
          } }));
    }

    /** "Make 2 Wooden Crates": the way to what the upgrade misses, while a workshop can start on it; else null. */
    function makeButton(p) {
      const g = p.goods.find((x) => x.make?.can > 0);
      if (!g) return null;
      const def = ctx.store.state.farm.objects[g.make.id].def;
      return h('span.pn-act.pn-make', kit.button({ label: t('v2-playui.barn.make', { q: Q(g.item, g.make.can * outOf(g)) }), icon: g.item, data: { make: g.item }, key: `make-${g.item}`,
        gate: () => {
          const now = barnUpgradePlan(ctx.store.state)?.goods.find((x) => x.item === g.item)?.make;
          return now?.can > 0 ? null : { code: now?.code ?? 'ALREADY_DONE' };
        },
        onClick: () => {
          const now = barnUpgradePlan(ctx.store.state)?.goods.find((x) => x.item === g.item)?.make;
          const it = now ? I.craft(now.id, now.recipe) : null;
          for (let i = 0; it && i < now.can; i++) if (ctx.act(it.type, it.args)?.ok === false) break;
        } }), h('small', t('v2-playui.barn.makeIn', { place: placeTitle(def, cname(def)) })));
    }
    /** Everything missing is being made: which workshop, one tap away (its queue has the times and the Hurry). */
    function comingRow(p) {
      const wait = p.goods.filter((g) => g.missing > 0);
      if (!wait.length || wait.some((g) => g.coming < g.missing)) return null;
      const at = Object.entries(ctx.store.state.farm.objects).find(([, o]) => (o.queue ?? []).some((q) => q.r === wait[0].item));
      return h('div.pn-coming', icon(wait[0].item, { size: 28, alt: '' }), h('span', t('v2-playui.barn.coming', { q: Q(wait[0].item, wait[0].coming) })),
        at ? h('button.pn-chipbtn', { type: 'button', 'data-sfx': 'own', dataset: { key: 'barn-coming' }, on: { click: () => ctx.open('building', { id: at[0] }) } }, t('market.card.open')) : null);
    }
    /** Units one run makes: what is missing after the coming ones, shared over the runs it takes. */
    const outOf = (g) => Math.max(1, Math.round((g.missing - g.coming) / g.make.runs));

    /** The surplus sale of the last 10 minutes (a version 1 screen still offers it), with its Undo, or nothing. */
    function surplusUndo(st) {
      const sp = st.farm.surplus;
      if (!sp || !has('undoSurplus') || !(sp.at + 600_000 > ctx.now())) return null;
      return h('div.pn-surplus.pn-surplus-undo',
        h('div.pn-surplus-text', h('b', t('market.barn.surplusSold')), h('span', sp.by === ctx.store.pid
          ? t('market.barn.soldYou', { n: (sp.rows || []).reduce((n, r) => n + (r.qty ?? 0), 0) })
          : t('market.barn.soldBy', { name: st.players[sp.by]?.name ?? t('market.kit.someone'), n: (sp.rows || []).reduce((n, r) => n + (r.qty ?? 0), 0) }))),
        kit.timer(h('span.pn-timer'), { end: sp.at + 600_000, prefix: t('market.barn.undoFor') }),
        kit.button({ label: t('market.barn.undo'), cls: 'btn--sky', type: 'undoSurplus', args: {} }));
    }

    // ---- a stack ------------------------------------------------------------------------------------------------------

    /** Items the Feed Mill may take for its ingredient classes (the "not for feed" toggle makes sense only there). */
    const feedable = new Set(live('feeds').flatMap((f) => f.classes.flatMap(({ cls }) => classMembers(cls))));

    function row(st, s) {
      const keep = keepOf(st, s.id);
      const rule = autoOf(st, s.id);
      const n = rule ? rule.n : keep.n;
      const isOpen = open.has(s.id);
      const set = Boolean(rule) || keep.n > 0;
      const by = rule ? rule.by : keep.by;
      const toggle = () => { if (isOpen) open.delete(s.id); else open.add(s.id); update(true); };
      return h(`div.pn-barnrow${isOpen ? '.open' : ''}`, { role: 'listitem', dataset: { item: s.id } },
        icon(s.id, { size: 44 }),
        h('div.pn-barnrow-name', h('b', cname(s.id)),
          h('span', { title: t('market.barn.inStock', { n: s.n }) }, h('span.pn-barnrow-n', `×${fmt(s.n)}`),
            s.sellable ? [' · ', h('span.pn-cost', svgIcon('coin', 14), fmt(s.sell))] : s.supply ? '' : ` · ${t('market.barn.notSold')}`),
          rule ? h('span.pn-barnrow-rule', ruleText(rule.n)) : null,
          s.noFeed ? h('span.pn-barnrow-nofeed', t('v2-playui.barn.notForFeed')) : null),
        h('div.pn-barnrow-acts',
          h(`button.pn-chipbtn.pn-keep-open${set ? '.set' : ''}`, { type: 'button', 'aria-expanded': String(isOpen), dataset: { key: `keep-${s.id}` },
            title: t('market.barn.keepTip'), 'aria-label': `${cname(s.id)}: ${set ? t('market.sell.keeping', { n }) : t('market.barn.keepSome')}`, on: { click: toggle } },
          svgIcon('lock', 16), set ? fmt(n) : h('span', t('market.barn.keep'))),
          s.sellable ? h('button.pn-chipbtn', { type: 'button', 'data-sfx': 'own', dataset: { key: `sell-${s.id}` }, on: { click: () => ctx.open('market', { tab: 'sell', item: s.id }) } }, t('market.barn.sell')) : null),
        isOpen ? editor(st, s, { keep, rule, n, by }) : null);
    }

    /** The stack's own settings under its line: how many stay (a slider), "Sell the rest by itself", "Animal feed". */
    function editor(st, s, { keep, rule, n, by }) {
      const { max, step } = keepScale(s.n, n);
      const out = h('output.pn-keep-n', fmt(n));
      const says = h('p.pn-keep-says');
      const send = (v) => { for (const a of keepActs(ctx.store.state, s.id, v)) ctx.act(a.type, a.args); };
      const quote = (v) => {
        const sale = tidyOf(ctx.store.state, s.id, v, ctx.now(), ctx.store.pid);
        const r = { item: s.id, n: v, floor: sale.floor, qty: sale.qty, coins: sale.coins, kept: keep.n > 0 && rule ? Math.min(keep.n, v) : keep.n, claims: claimsOf(ctx.store.state, s.id) };
        says.textContent = rule ? [ruleSells(r), ruleWaits(r)].filter(Boolean).join('. ') : v > 0 ? t('market.barn.keepTip') : '';
        says.hidden = !says.textContent;
      };
      const range = h('input.pn-range', { type: 'range', min: '0', max: String(max), step: String(step), value: String(Math.min(max, n)), dataset: { key: `keepn-${s.id}` },
        'aria-label': t('market.barn.keepAtLeast', { item: N(s.id) }), on: {
          input: (e) => { out.textContent = fmt(Number(e.target.value)); quote(Number(e.target.value)); },
          change: (e) => send(Number(e.target.value)) } });
      quote(n);
      return h('div.pn-keepbox',
        h('div.pn-keep', h('span.pn-keep-label', t('market.barn.keep')), range, out),
        says,
        h('div.pn-keep-switches',
          s.sellable && !s.supply ? switchEl({ key: `rule-${s.id}`, on: Boolean(rule), label: t('v2-playui.barn.sellRest'), state: null, aria: t('v2-playui.barn.sellRestAria', { item: N(s.id) }),
            click: () => { const it = I.setKeep(s.id, rule ? null : n || AUTO_SALE.keep); ctx.act(it.type, it.args); } }) : null,
          feedable.has(s.id) && has(I.noFeed(s.id, true).type) ? feedSwitch(s) : null),
        (rule || keep.n > 0) && by && by !== 'sys' ? h('span.pn-keep-by', tParts('v2-playui.barn.setBy', { who: who(st, by, { me: ctx.store.pid }) })) : null);
    }

    function switchEl({ key, on, label, state, aria, title, click }) {
      return h(`button.pn-feedswitch.pn-feedtoggle.${on ? 'on' : 'off'}${state === null ? '.plain' : ''}`, {
        type: 'button', role: 'switch', 'aria-checked': String(on), dataset: { key }, 'aria-label': aria, title: title ?? null, on: { click } },
      h('span.pn-switch-track', { 'aria-hidden': 'true' }, h('span.pn-switch-knob', svgIcon(on ? 'check' : 'close', 14))),
      h('span.pn-switch-text', label, state === null ? null : h('b', state)));
    }

    /**
     * "Animal feed: allowed / not allowed" for one stack: a real switch (role=switch, aria-checked) with its state in
     * words, colour and a glyph, so it can never be read as a button that does the opposite (owner report 2026-10-04:
     * a "Feed ok" chip clicked by accident kept 76 Wheat out of the Feed Mill). No confirm; an Undo toast instead.
     */
    function feedSwitch(s) {
      const allowed = !s.noFeed;
      const state = allowed ? t('market.barn.feed.allowed') : t('market.barn.feed.notAllowed');
      return switchEl({ key: `nofeed-${s.id}`, on: allowed, label: t('market.barn.feed.label'), state,
        aria: t('market.barn.feed.aria', { item: N(s.id), state }),
        title: allowed ? t('market.barn.feed.onTip', { item: N(s.id) }) : t('market.barn.feed.offTip', { item: N(s.id) }),
        click: () => {
          const on = !s.noFeed;               // the new "not for feed" value
          actUndoable(ctx.act, toast, I.noFeed(s.id, on), I.noFeed(s.id, !on), noFeedText(s.id, on));
        } });
    }

    /** Objects sold in the last 10 minutes (farm.trash): either of you can bring one back (GDD §6.3). */
    function renderTrash(st) {
      trash.replaceChildren();
      const now = ctx.now();
      const rows = Object.entries(st.farm.trash ?? {}).filter(([, r]) => r && r.until > now && r.obj).sort((a, b) => b[1].until - a[1].until);
      if (!rows.length) return;
      trash.append(h('h3.pn-h', h('span', t('market.barn.trash'))),
        ...rows.map(([id, r]) => h('div.pn-trashrow', icon(r.obj.def, { size: 36 }),
          h('span', tParts(r.coins ? 'market.barn.trashRowFor' : 'market.barn.trashRow', { item: h('b', defOf(r.obj.def) ? cname(r.obj.def) : r.obj.def),
            who: who(st, r.by, { me: ctx.store.pid }), coins: r.coins })),
          kit.timer(h('span.pn-timer'), { end: r.until, prefix: t('market.barn.goneIn') }),
          kit.button({ label: t('market.barn.bringBack'), cls: 'pn-xs', ...lazyI(() => I.restore(id)), data: { restore: id },
            hint: () => ({ coins: Math.max(0, r.coins - ctx.store.state.farm.wallet.coins) }) }))));
    }

    update();
    return { update, destroy: shelf.stop };
  },
};

const lazyI = (f) => ({ type: () => f().type, args: () => f().args });
