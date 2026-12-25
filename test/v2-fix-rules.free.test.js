// QA round 2 D-2: a prize was left in the tray, both farmers put it down in the same moment, both buttons said "Place" with no
// price, and the second one paid 2,400 coins. What a screen shows for nothing is bought only after a question: the tray of
// the farm, the tray of the room, the day's free order.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ORDERS, CONTENT, live, defOf, xpForLevel } from '../shared/content/index.js';
import { ACTIONS } from '../shared/rules/index.js';
import { Tx } from '../shared/rules/tx.js';
import { canPlace } from '../shared/rules/grid.js';
import { openInterior } from '../shared/rules/actions/interior.js';
import { ERR, MSG, SOFT } from '../shared/net/protocol.js';
import { softCopy, dryCost } from '../public/js/ui/dialogs.js';
import { createInterior } from '../public/js/game/interior.js';
import { setLang } from '../public/js/i18n/index.js';
import { coopHarness, eventTarget, fakeController } from './helpers/client.js';
import { controllerRig } from './helpers/ui-shell.js';
import { farmAt, allLand, run, must, T0 } from './helpers/rules.js';
import { runDue } from './helpers/rules-goals.js';

beforeEach(() => { globalThis.window = eventTarget(); });
const BIG = ['BIG_SPEND'];
const rich = (o = {}) => { const s = farmAt(30, { coins: 50_000_000, acorns: 500, ...o }); allLand(s); return s; };
/** The n-th free spot of `def`, as `place` args. */
function spot(s, def, n = 0) {
  for (let z = 14; z < 110; z++) for (let x = 14; x < 110; x++) if (canPlace(s, def, x, z, 0) === null && n-- <= 0) return { def, x, z, rot: 0 };
  throw new Error(`no spot for ${def}`);
}
/** Winter Lights is on and its first prize (the String Lights) was taken once, so the shop sells more of them. */
const wonLights = (s) => { Object.assign(s.farm.event, { id: 'winter_lights', y: 2026, n: 12, got: { 1: 'p1' } }); };

test('the last free prize: the second farmer is asked for its price and pays nothing before a yes', () => {
  const s = rich();
  wonLights(s);
  s.farm.storage.light_string = 1;
  must(s, 'place', { ...spot(s, 'light_string'), max: 0 }, { pid: 'p1' });
  const was = s.farm.wallet.coins;
  const mine = { ...spot(s, 'light_string', 40), max: 0 };
  assert.equal(run(s, 'place', mine, { pid: 'p2' }).code, ERR.PRICE);
  assert.ok(SOFT.has(ERR.PRICE), 'a question, not an error');
  assert.equal(s.farm.wallet.coins, was);
  must(s, 'place', { ...mine, max: defOf('light_string').cost }, { pid: 'p2' });
  assert.equal(was - s.farm.wallet.coins, 2400, 'yes buys it at the price of the question');
});

test('a piece paid in Acorns asks too; one that cannot be had now is simply gone, it does not "unlock later"', () => {
  const s = rich();
  s.farm.storage = { star_lanterns: 1, sleigh: 1, hay_bales: 1 };
  for (const [def, code] of [['star_lanterns', ERR.PRICE], ['sleigh', ERR.NOT_FOUND]]) {
    must(s, 'place', { ...spot(s, def), max: 0 }, { pid: 'p1' });
    assert.equal(run(s, 'place', { ...spot(s, def, 40), max: 0, confirm: BIG }, { pid: 'p2' }).code, code, def);
  }
  must(s, 'place', { ...spot(s, 'hay_bales'), max: 0 }, { pid: 'p1' });
  s.farm.wallet.coins = 3;
  assert.equal(run(s, 'place', { ...spot(s, 'hay_bales', 40), max: 0 }, { pid: 'p2' }).code, ERR.NOT_FOUND, 'no question the purse cannot answer');
  assert.equal(run(s, 'place', spot(s, 'sleigh', 40), { pid: 'p2' }).code, ERR.LOCKED, 'without a seen price: as before');
});

/** The farmhouse room, open. */
function withRoom(s) {
  for (const p of live('restoration')) s.farm.restore[p.id] = { s: {}, b: Object.fromEntries(p.bundles.map((b) => [b.id, T0])), done: T0 };
  openInterior(new Tx(s), { now: T0, pid: 'p1' });
  return s;
}
// two may be owned, so a second one can be bought
const POT = { def: 'fern_pot', x: 0, z: 6 };
const POT_COST = CONTENT.furniture.get('fern_pot').cost;

test('the same in the farmhouse: the last piece of the room\'s tray', () => {
  const s = withRoom(rich());
  s.farm.interior.tray = { fern_pot: 1, footstool: 1 };
  must(s, 'furnish', { ...POT, max: 0 }, { pid: 'p1' });
  const was = s.farm.wallet.coins;
  assert.equal(run(s, 'furnish', { ...POT, x: 7, max: 0 }, { pid: 'p2' }).code, ERR.PRICE);
  assert.equal(s.farm.wallet.coins, was);
  must(s, 'furnish', { ...POT, x: 7, max: POT_COST }, { pid: 'p2' });
  assert.equal(was - s.farm.wallet.coins, POT_COST);
  // of a footstool there is only one: gone, not "that is all you can have"
  must(s, 'furnish', { ...POT, def: 'footstool', x: 5, max: 0 }, { pid: 'p1' });
  assert.equal(run(s, 'furnish', { ...POT, def: 'footstool', x: 6, max: 0 }, { pid: 'p2' }).code, ERR.NOT_FOUND);
});

test('the day\'s free order, pressed by both: the second one is asked before an Acorn goes', () => {
  const s = rich();
  runDue(s, T0);
  const now = T0 + 5;
  for (const slot of [0, 1]) must(s, 'orderDiscard', { slot, n: s.farm.orders.slots[slot].order.n }, { now });
  const was = s.farm.wallet.acorns;
  must(s, 'orderRush', { slot: 0, max: 0 }, { pid: 'p1', now });
  assert.equal(run(s, 'orderRush', { slot: 1, max: 0 }, { pid: 'p2', now }).code, ERR.PRICE);
  assert.equal(s.farm.wallet.acorns, was);
  must(s, 'orderRush', { slot: 1, max: ORDERS.refillAcorns }, { pid: 'p2', now });
  assert.equal(was - s.farm.wallet.acorns, ORDERS.refillAcorns);
});

test('two phones in the same moment: both send what they saw, one prize is placed, nobody pays, the later one hears PRICE', async () => {
  const h = coopHarness();
  for (const s of [h.state, h.a.store.state, h.b.store.state]) {
    s.farm.xp = xpForLevel(12); s.farm.wallet.coins = 50_000; s.farm.storage = { hay_bales: 1 }; withRoom(s); s.farm.interior.tray = { fern_pot: 1 };
  }
  const a = await fakeController(h.a);
  const b = await fakeController(h.b);
  const last = (type) => h.b.toServer.filter((m) => m.t === MSG.ACT && m.type === type).at(-1).args;
  const rejects = [];
  h.b.store.on('reject', (r) => rejects.push(r.code));
  for (const [type, one, two] of [['place', spot(h.state, 'hay_bales'), spot(h.state, 'hay_bales', 9)], ['furnish', POT, { ...POT, x: 7 }]]) {
    assert.equal(a.ctl.do(type, one).ok, true, type);
    assert.equal(b.ctl.do(type, two).ok, true, type);
    assert.equal(last(type).max, 0, `${type}: it cost nothing on the screen`);
    h.flush();
    assert.equal(h.state.farm.wallet.coins, 50_000, type);
  }
  assert.deepEqual(rejects, [ERR.PRICE, ERR.PRICE]);
  // a priced one still goes with its price
  b.ctl.do('place', spot(h.b.store.state, 'hay_bales', 9));
  assert.equal(last('place').max, defOf('hay_bales').cost);
});

/** The partner's farmer (p2) puts `def` down on the server while my phone holds one. */
function partnerPlaces(r, def) {
  const s = r.h.state;
  assert.equal(r.h.b.store.act('place', { ...spot(s, def, 60), max: 0 }).ok, true);
  r.h.flush();
}
const benches = (s) => Object.values(s.farm.objects).filter((o) => o.def === 'sunset_bench').length;

test('the partner takes the last one while it is in my hand: my tap asks, also when the button had its price by then', async () => {
  const r = await controllerRig();
  for (const s of [r.h.state, r.h.a.store.state, r.h.b.store.state]) { s.farm.xp = xpForLevel(5); s.farm.wallet.coins = 50_000; s.farm.storage = { sunset_bench: 1 }; }
  r.c.place('sunset_bench');
  const at = spot(r.store.state, 'sunset_bench');
  r.ptr.move(at.x, at.z);
  partnerPlaces(r, 'sunset_bench');
  assert.ok(r.c.tool.build, 'the shop has more of them: it stays in the hand');
  r.ptr.click(at.x, at.z);
  assert.equal(benches(r.store.state), 1);
  assert.equal(r.store.state.farm.wallet.coins, 50_000);
  const [code, ask] = r.toasts.at(-1);
  assert.equal(code, ERR.PRICE);
  assert.equal(ask.args.max, 0, 'the card knows that it was ours for nothing');
  // yes: the card sends the new price
  assert.equal(r.c.do('place', { ...ask.args, max: defOf('sunset_bench').cost }).ok, true);
  assert.equal(benches(r.store.state), 2);
});

test('the partner takes a prize no shop sells while it is in my hand: the hand opens and says who was faster', async () => {
  const r = await controllerRig();
  for (const s of [r.h.state, r.h.a.store.state, r.h.b.store.state]) { s.farm.xp = xpForLevel(12); s.farm.storage = { sleigh: 1 }; }
  r.c.place('sleigh');
  const at = spot(r.store.state, 'sleigh');
  r.ptr.move(at.x, at.z);
  partnerPlaces(r, 'sleigh');
  assert.equal(r.c.tool.build, null);
  assert.equal(r.c.tool.id, 'hand');
  assert.deepEqual(r.toasts, [[ERR.NOT_FOUND, { by: 'p2' }]], 'once, never "unlocks at a higher level"');
});

test('placing the last one myself says nothing of the kind', async () => {
  const r = await controllerRig();
  for (const s of [r.h.state, r.h.a.store.state, r.h.b.store.state]) { s.farm.xp = xpForLevel(12); s.farm.storage = { sleigh: 1 }; }
  r.c.place('sleigh');
  const at = spot(r.store.state, 'sleigh');
  r.ptr.move(at.x, at.z);
  r.ptr.click(at.x, at.z);
  r.h.flush();
  assert.equal(Object.values(r.store.state.farm.objects).filter((o) => o.def === 'sleigh').length, 1);
  assert.deepEqual(r.toasts, []);
});

test('inside the farmhouse the last piece of ours leaves the hand: the next tap bought one with no word', () => {
  const s = withRoom(rich());
  s.farm.interior.tray = { fern_pot: 1 };
  const store = { ready: true, state: s, pid: 'p1', cid: 'c1', seq: 0, now: () => T0, on() {} };
  const acts = [];
  const floor = { x: 0, z: 6 };
  const view = { interior: { enter() {}, exit() {}, ghost() {}, pick: () => ({ kind: 'floor', ...floor, inside: true }) } };
  const room = createInterior({ store, view, avatar: { walkTo: (x, z, w, d, fn) => fn(), setActivity() {} },
    perform: (type, args) => { acts.push(args); const r = run(s, type, args); return r.ok ? { ok: true } : { ok: false, code: r.code }; } });
  room.enter();
  room.place('fern_pot');
  room.at({ x: 0, y: 0 });
  assert.equal(acts[0].max, 0);
  assert.equal(room.held, null, 'the pot from our tray stands there; another one would cost coins');
  // one I chose to buy goes with its price
  s.farm.interior.items = {};
  room.place('fern_pot');
  room.at({ x: 0, y: 0 });
  assert.equal(acts[1].max, POT_COST);
  assert.equal(room.held?.def, 'fern_pot', 'it stays in the hand for the next');
  // the partner put ours down first: asked, and the hand is empty (the card holds the spot)
  room.cancel();
  s.farm.interior.items = {};
  s.farm.interior.tray = { fern_pot: 1 };
  room.place('fern_pot');
  s.farm.interior.tray = {};
  const was = s.farm.wallet.coins;
  room.at({ x: 0, y: 0 });
  assert.equal(acts.at(-1).max, 0);
  assert.equal(s.farm.wallet.coins, was);
  assert.equal(room.held, null);
});

test('the card says that the free one is gone and what another costs, in coins or Acorns (EN and BG)', async () => {
  const s = rich();
  runDue(s, T0);
  const now = T0 + 5;
  for (const slot of [0, 1]) must(s, 'orderDiscard', { slot, n: s.farm.orders.slots[slot].order.n }, { now });
  must(s, 'orderRush', { slot: 0 }, { pid: 'p1', now });
  const ask = (type, args) => softCopy('PRICE', { state: s, pid: 'p2', type, args: { ...args, max: 0 }, cost: dryCost(s, type, args, 'p2', now), now });
  for (const [lang, bales, acorn] of [['en', /costs 230 coins/, /costs 1 acorn\./], ['bg', /230 монети/, /1 жълъд\./]]) {
    await setLang(lang);
    const card = ask('place', spot(s, 'hay_bales'));
    const order = ask('orderRush', { slot: 1 });
    assert.match(card.lead, bales);
    assert.match(order.lead, acorn);
    for (const c of [card, order]) {
      assert.match(c.lead, new RegExp(s.players.p1.name));
      assert.doesNotMatch(`${c.title} ${c.lead} ${c.ok}`, /\{|undefined|toasts\./);
    }
  }
  await setLang('en');
});

test('the card asks the price that is paid, also when the purchase ends a quest: "Buy it" is taken the first time', () => {
  const s = rich();
  const args = spot(s, 'fountain');
  const bought = structuredClone(s);
  assert.ok(must(bought, 'place', { ...args, confirm: BIG }).tx.events.some((e) => e.e === 'questDone' && e.coins > 0), 'a reward comes with it');
  const cost = dryCost(s, 'place', args, 'p1', T0);
  assert.equal(cost.coins, defOf('fountain').cost);
  must(s, 'place', { ...args, max: cost.coins, confirm: BIG });
});

test('a farmer alone (two devices, one tray) gets the same card without a name that is not there', async () => {
  const s = farmAt(12, { players: ['p1'] });
  allLand(s);
  const args = spot(s, 'hay_bales');
  for (const lang of ['en', 'bg']) {
    await setLang(lang);
    const c = softCopy('PRICE', { state: s, pid: 'p1', type: 'place', args: { ...args, max: 0 }, cost: dryCost(s, 'place', args, 'p1', T0), now: T0 });
    assert.match(c.lead, /230/);
    assert.doesNotMatch(c.lead, /\{|undefined|null/);
  }
  await setLang('en');
});

test('every action that can turn from free to paid takes the price that was seen', () => {
  for (const type of ['place', 'furnish', 'orderRush']) assert.ok(Object.hasOwn(ACTIONS[type].schema, 'max'), type);
});
