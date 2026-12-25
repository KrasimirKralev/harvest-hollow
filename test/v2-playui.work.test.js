// version 2, phase 2 (lane playui): the taps saved in the homes and the workshops. The rules of refilling and feeding are
// theirs (test/v2-rules.*.test.js); here: the price on "Feed all" is what the tap pays, the Foreman's row comes and goes
// with him, a recipe says once what is missing, the time wears a clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './ui-qa2-dom.js';
import { farmAt, put, T0 } from './helpers/rules-goals.js';
import { runAction, makeCtx } from '../shared/rules/index.js';
import { animalsPanel, tendHome } from '../public/js/ui/panels/animals.js';
import { svgIcon } from '../public/js/ui/dom.js';
import { buildingPanel } from '../public/js/ui/panels/building.js';

installDom();
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);

/** A panel's context over a plain state. */
function ctxOf(state, args) {
  const body = document.createElement('div');
  document.body.append(body);
  const store = { state, pid: 'p1', now: () => T0, on: () => () => {}, emit() {}, act: () => ({ ok: true }) };
  return { body, ctx: { name: 'x', args, store, body, el: body, now: () => T0, tab: null,
    ui: { panels: { open: () => true, has: () => true, retitle() {}, badge() {} }, toast() {} },
    every: () => () => {}, subscribe: () => () => {}, on: () => () => {}, act: () => ({ ok: true }), open() {}, close() {}, setTitle() {}, refreshTabs() {},
    controller: { input: 'mouse', setTool() {}, do: () => ({ ok: true }) } } };
}

test('"Feed all" takes the coins it names, and collects in the same tap', () => {
  const s = farmAt(40);
  const coop = put(s, 'coop');
  s.farm.wallet.coins = 5000;
  s.farm.inventory.chicken_feed = 0;
  for (let i = 0; i < 3; i++) s.farm.objects[`hen${i}`] = { def: 'chicken', home: coop, placedAt: T0, by: 'p1', adultAt: T0 - 1, fedAt: null, readyAt: null, cycle: 0, cut: 0 };
  const rules = makeCtx(s, { now: T0, pid: 'p1', cid: 'zz', seq: 1, grace: 0 });
  const p = tendHome(s, coop, rules);
  assert.equal(p.feed, 3);
  assert.ok(p.coins > 0, 'the feed is bought');
  const { ctx, body } = ctxOf(s, { id: coop });
  animalsPanel.mount(body, ctx);
  const b = body.querySelector('[data-tend]');
  assert.match(b.textContent, new RegExp(`Feed all\\s*${p.coins}`));
  body.remove();
  const was = s.farm.wallet.coins;
  assert.ok(runAction(s, { type: 'tend', args: { ids: [coop], buy: true } }, rules).ok);
  assert.equal(was - s.farm.wallet.coins, p.coins);
});

test('"Feed all" on a thin wallet: the shortfall is the real one, and a part of the coop is called a part', () => {
  const s = farmAt(40);
  const coop = put(s, 'coop');
  s.farm.inventory.chicken_feed = 0;
  for (let i = 0; i < 5; i++) s.farm.objects[`hen${i}`] = { def: 'chicken', home: coop, placedAt: T0, by: 'p1', adultAt: T0 - 1, fedAt: null, readyAt: null, cycle: 0, cut: 0 };
  const rules = () => makeCtx(s, { now: T0, pid: 'p1', cid: 'zz', seq: 1, grace: 0 });
  s.farm.wallet.coins = 100_000;
  const whole = tendHome(s, coop, rules());
  assert.deepEqual([whole.feed, whole.hungry, whole.need], [5, 5, 0]);
  const look = () => {
    const { ctx, body } = ctxOf(s, { id: coop });
    animalsPanel.mount(body, ctx);
    const b = body.querySelector('[data-tend]');
    const why = body.querySelectorAll('.pn-why').find((w) => w.id === b.getAttribute('aria-describedby'));
    const out = { text: b.textContent, off: b.disabled, why: why.hidden ? '' : why.textContent };
    body.remove();
    return out;
  };
  s.farm.wallet.coins = 1;
  const poor = tendHome(s, coop, rules());
  assert.equal(poor.code, 'NO_COINS');
  assert.equal(poor.need, whole.coins - 1);
  const no = look();
  assert.ok(no.off);
  assert.match(no.text, new RegExp(`Feed all\\s*${whole.coins}`), 'what all of them cost');
  assert.match(no.why, new RegExp(`${whole.coins - 1} more`), 'and what is missing');
  s.farm.wallet.coins = whole.coins - 1;
  const part = tendHome(s, coop, rules());
  assert.ok(part.feed > 0 && part.feed < 5);
  const some = look();
  assert.equal(some.off, false);
  assert.match(some.text, new RegExp(`Feed ${part.feed} of 5\\s*${part.coins}`));
  assert.ok(runAction(s, { type: 'tend', args: { ids: [coop], buy: true } }, rules()).ok);
  assert.equal(Object.values(s.farm.objects).filter((o) => o.def === 'chicken' && o.readyAt !== null).length, part.feed);
  assert.equal(s.farm.wallet.coins, whole.coins - 1 - part.coins);
  const rest = look();                                                 // the others eat; these wait for coins, and it says so
  assert.ok(rest.off);
  assert.match(rest.why, new RegExp(`${tendHome(s, coop, rules()).need} more`));
  assert.ok(tendHome(s, coop, rules()).need > 0);
});

test('"Same again" stands by the queue only with a Foreman; a short recipe says it on its chip, not under Make too', () => {
  const s = farmAt(40);
  const mill = put(s, 'mill');
  const look = () => {
    const { ctx, body } = ctxOf(s, { id: mill });
    buildingPanel.mount(body, ctx);
    const out = { again: body.querySelector('[data-refill]'), card: body.querySelector('.pn-recipe') };
    out.chip = out.card.querySelector('.pn-ins').textContent;
    out.why = [...out.card.querySelectorAll('.pn-recipe-why .pn-why')].every((w) => w.hidden);
    out.clock = out.card.querySelector('.pn-recipe-facts svg').innerHTML;
    body.remove();
    return out;
  };
  s.farm.objects[mill].last = 'flour';
  s.farm.inventory.wheat = 0;
  assert.equal(look().again, null, 'no Foreman, no row');
  s.farm.machines = { foreman: { tier: 1 } };
  const got = look();
  assert.ok(got.again, 'the Foreman offers it');
  assert.match(got.chip, /need 3 more/);
  assert.equal(got.why, true, 'under Make it is not written again (the button is still described by it)');
  assert.equal(got.clock, svgIcon('clock').innerHTML, 'a clock at the time');
  assert.notEqual(got.clock, svgIcon('star').innerHTML);
});
