// "Tidy up" (version 2, gameplay M4): the Barn made roomy in one look. Every good over its keep number is a line: how
// many there are, how many stay, what the rest pays; a tap takes a good out, a tap on its number opens its slider. The
// button says the whole sum before anything is sold. "From now on too" turns the numbers into rules (setKeep): the rest
// then sells by itself when a farmer brings in more. The rules in force stand below, each with who set it.
//
//   ui.panels.open('tidy')     numbers: tidy-plan.js and shared/rules/auto-sale.js; words: ui/machine-words.js
import { autoView } from '../../../../shared/rules/auto-sale.js';
import { AUTO_SALE } from '../../../../shared/content/index.js';
import { h, icon, svgIcon, fmt, createKit, empty, who, fill } from './kit.js';
import { keepScale } from './barn.js';
import { tidyPlan } from './tidy-plan.js';
import { I } from './intents.js';
import { ruleText, ruleSells, ruleWaits } from '../machine-words.js';
import { answers } from '../../game/answers.js';
import { t, tn, N, name as cname } from '../../i18n/index.js';

export const tidyPanel = {
  mount(body, ctx) {
    const kit = createKit(ctx);
    const st = () => ctx.store.state;
    // "From now on too" starts off: a rule that sells by itself is opted into, never slipped in with a sale (scope 12)
    const pick = { keep: AUTO_SALE.keep, moved: false, per: {}, off: new Set(), stay: false, open: null, rule: null };
    // how high the list and the button were when the slider emptied it: the sheet keeps its height, the slider its place
    let rest = 0;
    const emptied = () => { const el = main.querySelector('.pn-tidylist'); if (el) rest = el.offsetHeight + foot.offsetHeight; };
    const plan = () => tidyPlan(st(), ctx.now(), ctx.store.pid, pick);
    const main = h('div.pn-tidy');
    const foot = h('div.pn-tidyfoot', { 'data-sticky-foot': '1' });
    const rules = h('div.pn-tidyrules');
    body.append(main, rules, foot);

    const update = kit.memo(body, () => [plan(), autoView(st(), ctx.now(), ctx.store.pid), pick.keep, pick.open, pick.rule, pick.stay, Object.values(st().players).map((p) => p.name)], render);

    /** A slider that speaks while it moves and settles when the finger lifts (a redraw under a drag would drop it). */
    function slider(key, n, max, step, label, { move, set }) {
      return h('input.pn-range', { type: 'range', min: '0', max: String(max), step: String(step), value: String(Math.min(max, n)), 'aria-label': label, dataset: { key },
        on: { input: (e) => move(Number(e.target.value)), change: (e) => set(Number(e.target.value)) } });
    }

    function render() {
      const p = plan();
      const line = h('b', t('v2-playui.tidy.keepEach', { n: pick.keep }));
      // a slider that was moved stays under the finger: pulled to its end it took itself away, the only way back (QA r3 R3-2)
      fill(main, !p.rows.length && !pick.moved ? empty(t('v2-playui.tidy.none'), 'check') : [
        h('div.pn-tidykeep', line,
          slider('tidy-keep', pick.keep, 100, 5, t('market.barn.keep'), {
            move: (v) => { pick.keep = v; line.textContent = t('v2-playui.tidy.keepEach', { n: v }); quote(); },
            set: () => { pick.moved = true; emptied(); update(true); } })),
        p.rows.length ? h('div.pn-tidylist', { role: 'list' }, ...p.rows.map(row))
          : h('p.pn-hint.pn-tidynone', { style: { minHeight: `${rest}px` } }, t('v2-playui.tidy.noneAbove')),
        p.more ? h('p.pn-hint', t('v2-playui.tidy.more', { n: p.more })) : null]);
      renderFoot(p);
      renderRules();
      kit.refresh();
    }

    /** While a slider moves only the numbers follow. */
    function quote() {
      const p = plan();
      for (const r of p.rows) {
        const el = main.querySelector(`[data-item="${r.item}"]`);
        if (!el) continue;
        el.querySelector('.pn-tidy-n').textContent = t('v2-playui.tidy.fromTo', { have: r.have, n: r.have - r.qty });
        el.querySelector('.pn-tidy-c').lastChild.textContent = fmt(r.coins);
        const w = el.querySelector('.pn-tidy-w');
        w.textContent = ruleWaits(r) ?? '';
        w.hidden = !w.textContent;
      }
      const b = foot.querySelector('.pn-tidygo .pn-btn-label');
      if (b) fill(b, goLabel(p));
    }

    function row(r) {
      const on = !r.off && r.qty > 0;
      const isOpen = pick.open === r.item;
      const { max, step } = keepScale(r.have, r.n);
      return h(`div.pn-tidyrow${on ? '.on' : ''}`, { role: 'listitem', dataset: { item: r.item } },
        h('button.pn-tidy-pick', { type: 'button', role: 'checkbox', 'aria-checked': String(!r.off), 'aria-label': t('v2-playui.tidy.pick', { item: N(r.item) }), dataset: { key: `pick-${r.item}` },
          on: { click: () => { if (r.off) pick.off.delete(r.item); else pick.off.add(r.item); update(true); } } },
        h('span.pn-tidy-box', { 'aria-hidden': 'true' }, r.off ? null : svgIcon('check', 16)), icon(r.item, { size: 40, alt: '' }),
        h('span.pn-tidy-t', h('b', cname(r.item)), h('span.pn-tidy-c', svgIcon('coin', 15), h('span', fmt(r.coins))),
          // more stay than the number says: who they wait for (QA r1 O-13)
          h('span.pn-tidy-w', { hidden: !ruleWaits(r) }, ruleWaits(r)))),
        h('button.pn-tidy-n', { type: 'button', 'aria-expanded': String(isOpen), 'aria-label': t('market.barn.keepAtLeast', { item: N(r.item) }), dataset: { key: `n-${r.item}` },
          on: { click: () => { pick.open = isOpen ? null : r.item; update(true); } } }, t('v2-playui.tidy.fromTo', { have: r.have, n: r.have - r.qty })),
        isOpen ? slider(`keep-${r.item}`, r.n, max, step, t('market.barn.keepAtLeast', { item: N(r.item) }), {
          move: (v) => { pick.per[r.item] = v; quote(); }, set: (v) => { pick.per[r.item] = v; update(true); } }) : null);
    }

    const goLabel = (p) => [tn('v2-playui.tidy.go', p.units), ' ', h('span.pn-cost', svgIcon('coin', 20), fmt(p.coins))];

    function renderFoot(p) {
      foot.hidden = !p.rows.length;
      if (foot.hidden) { foot.replaceChildren(); return; }
      fill(foot,
        h(`button.pn-feedswitch.pn-feedtoggle.plain.${pick.stay ? 'on' : 'off'}`, { type: 'button', role: 'switch', 'aria-checked': String(pick.stay), dataset: { key: 'tidy-stay' },
          on: { click: () => { pick.stay = !pick.stay; update(true); } } },
        h('span.pn-switch-track', { 'aria-hidden': 'true' }, h('span.pn-switch-knob', svgIcon(pick.stay ? 'check' : 'close', 14))),
        h('span.pn-switch-text', h('b', t('v2-playui.tidy.stay')), t('v2-playui.tidy.stayText'))),
        kit.button({ label: goLabel(p), cls: 'pn-tidygo', data: { tidy: 'go' }, key: 'tidy-go', from: true, gate: () => (plan().units ? null : { code: 'EMPTY', hint: { text: t('v2-playui.tidy.pickSome') } }), onClick: go }));
    }

    function go() {
      const p = plan();
      const on = p.rows.filter((r) => !r.off && r.qty > 0);
      const acts = new Map();
      const heard = answers(ctx.store);
      const act = (it) => { const r = ctx.act(it.type, it.args); if (r?.ok) acts.set(ctx.store.seq, r.tx?.events ?? []); };
      for (const r of on) {
        if (pick.stay) { const it = I.setKeep(r.item, r.n); if (!r.rule || pick.per[r.item] !== undefined) act(it); }
        act(I.sell(r.item, r.qty, r.floor));
      }
      pick.per = {};
      pick.open = null;
      rest = 0;                            // sold, not slid away: the sheet may shrink, and a Barn sold to nothing is tidy
      if (!pick.keep) pick.moved = false;
      pick.stay = false;                   // it was said about this list, not about the next one (QA r1 O-1)
      // what the farm sold, not what this phone counted on: the partner may be cooking from the same Barn (QA r2 D-5)
      heard.after(acts, (events) => {
        const sold = events.filter((e) => e.e === 'sold');
        const sum = (k) => sold.reduce((n, e) => n + e[k], 0);
        if (sold.length) ctx.ui.toast(t('v2-playui.tidy.done', { n: sum('qty'), coins: sum('coins') }), { kind: 'coin', icon: 'coins' });
      });
      update(true);
    }

    function renderRules() {
      const list = autoView(st(), ctx.now(), ctx.store.pid);
      fill(rules, !list.length ? null : [h('h3.pn-h', t('v2-playui.tidy.rules')),
        h('div.pn-tidylist', { role: 'list' }, ...list.map((r) => {
          const isOpen = pick.rule === r.item;
          const { max, step } = keepScale(r.have, r.n);
          const says = h('span', [ruleSells(r), ruleWaits(r)].filter(Boolean).join('. '));
          const title = h('b', ruleText(r.n));
          return h('div.pn-rulerow', { role: 'listitem', dataset: { rule: r.item } }, icon(r.item, { size: 40, alt: '' }),
            h('div.pn-rulerow-t', h('small', cname(r.item), ' · ', who(st(), r.by, { me: ctx.store.pid })), title, says),
            h('div.pn-rulerow-a',
              h('button.pn-chipbtn', { type: 'button', 'aria-expanded': String(isOpen), dataset: { key: `rule-${r.item}` }, on: { click: () => { pick.rule = isOpen ? null : r.item; update(true); } } }, t('v2-playui.tidy.change')),
              h('button.pn-chipbtn', { type: 'button', dataset: { key: `stop-${r.item}` }, 'aria-label': t('v2-playui.tidy.stopAria', { item: N(r.item) }),
                on: { click: () => { const it = I.setKeep(r.item, null); ctx.act(it.type, it.args); } } }, t('v2-playui.tidy.stop'))),
            isOpen ? slider(`rulekeep-${r.item}`, r.n, max, step, t('market.barn.keepAtLeast', { item: N(r.item) }), {
              move: (v) => { title.textContent = ruleText(v); }, set: (v) => { const it = I.setKeep(r.item, v); ctx.act(it.type, it.args); } }) : null);
        }))]);
    }

    update();
    return { update: () => { update(); kit.refresh(); } };
  },
};
