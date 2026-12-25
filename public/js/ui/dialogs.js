// Dialogs (ui-shell lane): the "are you sure?" card for soft codes (BIG_SPEND, RESERVED, PINNED; GDD §6.3) and a
// generic confirm. Built as registry panels of size 'card' (wood frame, scrim, focus trap, Esc = no), stacked on top
// of whatever panel asked.
//
//   confirm({ title, lead, body?, icon?, cost?: { coins?, acorns? }, ok?, cancel?, okKind?, fine? }) -> Promise<bool>
//   softConfirm(code, { type, args })   the controller's local refusal with a SOFT code: explain, then re-send the
//                                        same action with args.confirm += [code] on "yes" (prediction as usual)
//   dryCost(state, type, args, pid, now) -> { coins, acorns } | null   what an action would spend (a dry run on a
//                                        clone with the soft code confirmed); used to show the real price
import { landRef } from './panels/w5-rules.js';
import { runAction, makeCtx } from '../../../shared/rules/index.js';
import { keptOf, acornsToday } from '../../../shared/rules/economy.js';
import { inputsFor, recipeDef, FEED_VALUABLE_MUL } from '../../../shared/rules/actions/crafting.js';
import { CONTENT, defOf, itemOf, machineOf, SAFETY, pluralOf } from '../../../shared/content/index.js';
import { ERR } from '../../../shared/net/protocol.js';
import { h, icon, svgIcon, fmt } from './dom.js';
import { t, tn, N, Q, name as cname } from '../i18n/index.js';

/** Coins and Acorns an action would spend, from a dry run on a deep clone (null when it cannot run). */
export function dryCost(state, type, args, pid, now) {
  try {
    const clone = structuredClone(state);
    const confirm = [...new Set([...(args.confirm || []), ERR.BIG_SPEND, ERR.RESERVED, ERR.PINNED])];
    const ctx = makeCtx(clone, { now, pid, cid: 'dryrun', seq: 1 });
    const r = runAction(clone, { type, args: { ...args, confirm } }, ctx);
    if (!r || !r.ok) return null;
    // what is paid, not what the purse loses: a purchase that ends a quest pays its reward in the same step, and a price
    // re-sent as `max` without it would be refused again and again
    const [was, is] = [state.farm, clone.farm];
    const more = (k) => (is.stats[k] ?? 0) - (was.stats[k] ?? 0);
    return {
      coins: Math.max(0, was.wallet.coins - is.wallet.coins + more('coins.earned') + more('coins.granted')),
      acorns: Math.max(0, was.wallet.acorns - is.wallet.acorns, more('acorns.spent')),
    };
  } catch {
    return null;
  }
}

/**
 * The partner's heads-up for a big purchase (GDD §6.3 BIG_SPEND: above 25 % of the treasury AND above 1,000 coins,
 * or >= 10 Acorns), from a purchase event the state already reflects. Pure; null when the purchase is not big.
 */
export function partnerHeadsUp(ev, state, who) {
  const coins = ev.coins || 0;
  const acorns = ev.acorns || 0;
  const before = state.farm.wallet.coins + coins;
  const big = (coins > SAFETY.bigSpend.minCoins && coins * 10000 > before * SAFETY.bigSpend.shareBp) || acorns >= SAFETY.bigSpend.acorns;
  if (!big) return null;
  const what = ev.def ? (defOf(ev.def) ? cname(ev.def) : ev.def)
    : ev.expansion ? (landRef(ev.expansion) ? cname(ev.expansion, { family: landRef(ev.expansion).family }) : t('toasts.dlg.newLand'))
      : ev.tool ? (CONTENT.tools.get(ev.tool) ? cname(ev.tool, { family: 'tools' }) : t('toasts.dlg.aTool')) : t('toasts.dlg.barnUpgrade');
  return t('toasts.dlg.headsUp', { who, what, price: coins ? tn('toasts.dlg.coins', coins) : tn('toasts.dlg.acorns', acorns) });
}

/** What a thing the action names is called ("a Pie Oven", "Eggs"). A machine, a piece of land and a tool have an argument of
 *  their own: "Spend this much?" stood before the Tractor and never said its name (QA r3 T3-9). */
function subjectOf(args, type = null) {
  if (!args) return null;
  const m = type === 'buyMachine' ? machineOf(args.id) : null;
  if (m) return { name: N(m.id, 'machines'), id: m.id, icon: m.model };
  if (args.expansion && landRef(args.expansion)) return { name: N(args.expansion, landRef(args.expansion).family), id: args.expansion, icon: 'coins' };
  if (args.tool && CONTENT.tools.get(args.tool)) return { name: N(args.tool, 'tools'), id: args.tool, icon: args.tool };
  const d = args.def ? defOf(args.def) : null;
  if (d) return { name: d.name ? N(args.def) : args.def, id: args.def, icon: args.def };
  const it = args.item ? itemOf(args.item) : null;
  if (it) return { name: it.name ? N(args.item) : args.item, id: args.item, icon: args.item };
  return null;
}

/** Version 2: big spends that leave nothing to take back (no receipt): the card never promises an Undo for them. */
const NO_UNDO = new Set(['enrichSoil', 'buyMachine', 'runMachine', 'tend']);

/** The friendly copy for a soft code (pure: tests read it). */
export function softCopy(code, { state, pid, args, cost, now = 0, type = null }) {
  const subj = subjectOf(args, type);
  const players = state ? state.players : {};
  const nameOf = (p) => (p && Object.hasOwn(players, p) ? players[p].name : t('common.partner'));
  if (code === ERR.BIG_SPEND) {
    const coins = cost && cost.coins;
    const acorns = cost && cost.acorns;
    const share = coins && state ? Math.round((coins / Math.max(1, state.farm.wallet.coins)) * 100) : null;
    const B = SAFETY.bigSpend;
    const partner = state ? Object.keys(state.players).filter((p) => p !== pid).map((p) => state.players[p].name)[0] : null;
    // the per-player daily Acorn line: several small Acorn buys add up to a heads-up too (rules isBigSpend)
    let today = 0;
    try { today = state && acorns > 0 && acorns < B.acorns ? acornsToday(state, pid, now) : 0; } catch { today = 0; }
    return {
      title: t('toasts.dlg.bigTitle'),
      lead: type === 'enrichSoil' ? tn('v2-playui.soil.ask', (args.ids ?? [args.id]).length)
        : subj ? t('toasts.dlg.buyThing', { thing: subj.name }) : t('toasts.dlg.spendThis'),
      body: acorns >= B.acorns
        ? tn('toasts.dlg.acornsStash', acorns)
        : acorns > 0 && today + acorns >= B.acornsPerPlayerDay
          ? tn('toasts.dlg.acornsToday', today + acorns, { partner: partner ?? t('hud.tip.yourPartner'), from: B.acornsPerPlayerDay })
          : share !== null && share > 0
            ? t('toasts.dlg.share', { pct: Math.min(100, share) })
            : t('toasts.dlg.bigPart'),
      fine: t(NO_UNDO.has(type) ? 'v2-playui.bigFine' : 'toasts.dlg.bigFine'),
      ok: t('toasts.dlg.buyIt'), okKind: 'go', icon: subj ? subj.icon : 'coins', cost,
    };
  }
  if (code === ERR.RESERVED) {
    const feed = feedAsk(state, args);
    if (feed) return feed;
    const k = state && args && args.item ? keptOf(state, args.item) : { n: 0, by: null };
    const mine = k.by === pid;
    let lead;
    if (k.n && subj) lead = t(mine ? 'toasts.dlg.keepMine' : 'toasts.dlg.keepTheirs', { name: nameOf(k.by), q: Q(subj.id, k.n) });
    else if (k.n) lead = tn(mine ? 'toasts.dlg.keepMineAny' : 'toasts.dlg.keepTheirsAny', k.n, { name: nameOf(k.by) });
    else lead = subj ? t('toasts.dlg.someKept', { item: N(subj.id) }) : t('toasts.dlg.someKeptAny');
    return {
      title: t('toasts.dlg.keptTitle'),
      lead,
      body: t('toasts.dlg.keptBody'),
      ok: t('toasts.dlg.useAnyway'), okKind: 'sun', icon: subj ? subj.icon : 'barn',
    };
  }
  if (code === ERR.PINNED) {
    return {
      title: t('toasts.dlg.pinnedTitle'),
      lead: t('err.PINNED'),
      body: t('toasts.dlg.pinnedBody'),
      ok: t('toasts.dlg.changeIt'), okKind: 'sun', icon: subj ? subj.icon : null,
    };
  }
  if (code === 'PRICE') {
    // the partner bought one a moment ago: the next copy costs more than the price that was on screen (RC-18); or put
    // down the last one that was ours for nothing (`max` 0), and only a new one is left (QA v2 r2 D-2)
    const now = cost && cost.coins ? tn('toasts.dlg.coins', cost.coins)
      : cost && cost.acorns ? tn('toasts.dlg.acorns', cost.acorns) : t('toasts.dlg.littleMore');
    if (args?.max === 0) {
      return { title: t('toasts.dlg.takenTitle'), lead: t('toasts.dlg.takenLead', { name: partnerOf(state, pid), now }),
        ok: t('toasts.dlg.buyIt'), okKind: 'go', icon: subj ? subj.icon : cost?.acorns ? 'acorns' : 'coins', cost };
    }
    // no thing in the action: the next step of something (a machine's tier, the Barn, a layer of golden soil)
    return {
      title: t('toasts.dlg.priceTitle'),
      lead: subj ? t('toasts.dlg.priceLead', { name: partnerOf(state, pid), thing: subj.name, now })
        : t(type === 'enrichSoil' ? 'toasts.dlg.priceSoil' : 'toasts.dlg.priceStep', { name: partnerOf(state, pid), now }),
      body: t('toasts.dlg.priceBody'), ok: t('toasts.dlg.buyIt'), okKind: 'go', icon: subj ? subj.icon : 'coins', cost,
    };
  }
  return { title: t('toasts.dlg.sure'), lead: t('toasts.dlg.goAhead'), ok: t('common.yes'), okKind: 'go' };
}

/**
 * A feed's RESERVED (wave-1 QA RC-17): only class members worth more than FEED_VALUABLE_MUL x the feed are left, so the
 * Feed Mill asks before it burns them. Names what a confirmed Make takes, from the rules' own walk. Null for anything
 * else (a recipe, a sale: the Keep N copy below).
 */
function feedAsk(state, args) {
  const r = state && args && typeof args.recipe === 'string' ? recipeDef(args.recipe) : null;
  if (!r || r.inputs || !Array.isArray(r.classes)) return null;
  const take = inputsFor(state, r, { valuable: true });
  if (!take) return null;
  const items = Object.keys(take).sort();
  const words = items.map((id) => (itemOf(id) ? t('hud.fert.input', { q: Q(id, take[id]) }) : `${fmt(take[id])} ${id}`));
  const list = words.length > 1 ? t('toasts.bloom.and', { list: words.slice(0, -1).join(', '), last: words.at(-1) }) : words[0];
  const dear = items.filter((id) => (itemOf(id)?.sell ?? 0) > FEED_VALUABLE_MUL * (r.sell ?? 0))
    .sort((a, b) => (itemOf(b)?.sell ?? 0) - (itemOf(a)?.sell ?? 0));
  const top = dear[0] ? itemOf(dear[0]) : null;
  const feed = N(r.id, 'recipes');
  return {
    title: t('toasts.dlg.worthTitle'),
    lead: t('toasts.dlg.worthLead', { list, feed }),
    body: top ? t('toasts.dlg.worthBody', { item: N(top.id), sell: top.sell, feed, worth: r.sell ?? 0 }) : t('toasts.dlg.worthBodyAny'),
    ok: t('toasts.dlg.useAnyway'), okKind: 'sun', icon: top ? top.id : r.id,
  };
}

function partnerOf(state, pid) {
  const other = state ? Object.keys(state.players).find((p) => p !== pid) : null;
  return other ? state.players[other].name : t('common.partner');
}

export function createDialogs(S) {
  const { ui } = S;
  let pending = null;     // { resolve, opts }

  function settle(v) {
    const p = pending;
    pending = null;
    if (p) p.resolve(v);
  }

  ui.panels.register('confirm', {
    title: (a) => a.title || t('toasts.dlg.sure'),
    size: 'card',
    modal: true,
    mount(body, ctx) {
      const o = (pending && pending.opts) || ctx.args;
      const yes = h(`button.btn${o.okKind && o.okKind !== 'go' ? `.btn--${o.okKind}` : ''}`, {
        type: 'button', on: { click: () => { settle(true); ctx.close(); } },
      }, o.ok || t('common.yes'));
      const no = h('button.btn.btn--paper', { type: 'button', on: { click: () => { settle(false); ctx.close(); } } }, o.cancel || t('toasts.dlg.notNow'));
      const costRow = o.cost && (o.cost.coins || o.cost.acorns)
        ? h('div.cost', o.cost.coins ? [icon('coins', { size: 30 }), fmt(o.cost.coins)] : null,
          o.cost.acorns ? [icon('acorns', { size: 30 }), fmt(o.cost.acorns)] : null)
        : null;
      body.append(h('div.dlg',
        o.icon ? icon(o.icon, { size: 92, cls: 'art' }) : svgIcon(o.glyph || 'star', 92),
        o.lead ? h('p.lead', o.lead) : null,
        costRow,
        o.body ? h('p.body', o.body) : null,
        h('div.acts', no, yes),
        o.fine ? h('p.fine', o.fine) : null));
      // the safe choice gets focus: Enter on a stray keypress never spends the treasury
      setTimeout(() => no.focus({ preventScroll: true }), 30);
    },
    onClose() { settle(false); },
  });

  function confirm(opts = {}) {
    settle(false);
    return new Promise((resolve) => {
      pending = { resolve, opts };
      const args = { title: opts.title || t('toasts.dlg.sure') };
      if (!ui.panels.open('confirm', args, { stack: true })) settle(false);
    });
  }

  async function softConfirm(code, { type, args = {} } = {}) {
    const state = S.store.state;
    // a price that went up (RC-18) is quoted without the old ceiling and re-sent with the new one
    const { max: _seen, ...free } = args;
    const cost = code === ERR.BIG_SPEND ? dryCost(state, type, args, S.store.pid, S.store.now())
      : code === 'PRICE' ? dryCost(state, type, free, S.store.pid, S.store.now()) : null;
    const copy = softCopy(code, { state, pid: S.store.pid, args, cost, now: S.store.now(), type });
    const ok = await confirm(copy);
    if (!ok) return null;
    if (code === 'PRICE') return S.controller.do(type, cost && cost.coins ? { ...free, max: cost.coins } : free);
    const confirmList = [...new Set([...(args.confirm || []), code])];
    return S.controller.do(type, { ...args, confirm: confirmList });
  }

  return { confirm, softConfirm };
}
