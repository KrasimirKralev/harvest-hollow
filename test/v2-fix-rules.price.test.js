// QA round 1 T-1, T-2, T-3: "the next step" of something is bought for the price on the button. Two farmers in front of
// the same new shop bought two tiers (25,000 on both screens, 405,000 paid), and two painters laid a second, dearer layer.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MACHINES, GROWTH, xpForLevel } from '../shared/content/index.js';
import { ACTIONS } from '../shared/rules/index.js';
import { nextTier } from '../shared/rules/actions/machines.js';
import { nextBarnUpgrade } from '../shared/rules/actions/storage.js';
import { slotPrice } from '../shared/rules/actions/crafting.js';
import { homeGrowth } from '../shared/rules/actions/animals.js';
import { upgradeView } from '../shared/rules/actions/upgrades.js';
import { ERR, SOFT, MSG } from '../shared/net/protocol.js';
import { softCopy, dryCost } from '../public/js/ui/dialogs.js';
import { setLang } from '../public/js/i18n/index.js';
import { coopHarness, eventTarget, fakeController } from './helpers/client.js';
import { farmAt, give, placeDef, allLand, idsOf, run, must, T0 } from './helpers/rules.js';

beforeEach(() => { globalThis.window = eventTarget(); });
const BIG = ['BIG_SPEND'];
const rich = (o = {}) => { const s = farmAt(30, { coins: 50_000_000, ...o }); allLand(s); return s; };

test('every machine: the second of two farmers who tap the same button is asked, never charged for the next tier', () => {
  for (const { id } of MACHINES) {
    const s = rich();
    const { coins } = nextTier(s, id);
    must(s, 'buyMachine', { id, max: coins, confirm: BIG }, { pid: 'p1' });
    const was = s.farm.wallet.coins;
    const second = run(s, 'buyMachine', { id, max: coins, confirm: BIG }, { pid: 'p2' });
    assert.equal(second.code, ERR.PRICE, id);
    assert.equal(s.farm.wallet.coins, was);
    assert.equal(s.farm.machines[id].tier, 1);
    // the answer to the question carries the new price; an old journal line carries none
    must(s, 'buyMachine', { id, max: nextTier(s, id).coins, confirm: BIG }, { pid: 'p2' });
    must(s, 'buyMachine', { id, confirm: BIG });
    assert.equal(s.farm.machines[id].tier, 3);
  }
  assert.ok(SOFT.has(ERR.PRICE));
});

test('without the coins for the next tier the answer is about the coins, not a question that cannot be said yes to', () => {
  const s = rich();
  const { coins } = nextTier(s, 'tractor');
  must(s, 'buyMachine', { id: 'tractor', max: coins, confirm: BIG });
  s.farm.wallet.coins = nextTier(s, 'tractor').coins - 1;
  assert.equal(run(s, 'buyMachine', { id: 'tractor', max: coins }).code, ERR.NO_COINS);
});

test('the other next steps too: the Barn, a workshop slot, room in a home, a tier of the house', () => {
  const s = rich();
  give(s, 'planks', 200); give(s, 'wooden_crate', 200); give(s, 'nails', 200);
  const bakery = placeDef(s, 'bakery');
  const coop = placeDef(s, 'coop');
  const house = idsOf(s, 'farmhouse')[0] ?? Object.keys(s.farm.objects).find((id) => upgradeView(s, id));
  for (const i of Object.keys(upgradeView(s, house).next.items)) give(s, i, 500);
  for (const [type, args, price] of [
    ['upgradeBarn', {}, () => nextBarnUpgrade(s).cost],
    ['upgradeSlot', { id: bakery }, () => slotPrice(s.farm.objects[bakery])],
    ['upgradeHome', { id: coop }, () => homeGrowth(s, coop).coins],
    ['upgradeObject', { id: house }, () => upgradeView(s, house).next.coins],
  ]) {
    const seen = price();
    assert.ok(seen > 0, type);
    // (room in a home costs the same inside one size of its house)
    do must(s, type, { ...args, max: seen, confirm: ['BIG_SPEND', 'RESERVED'] }); while (type === 'upgradeHome' && price() === seen);
    assert.ok(price() > seen, `${type}: the step after it is dearer`);
    const was = s.farm.wallet.coins;
    assert.equal(run(s, type, { ...args, max: seen, confirm: ['BIG_SPEND', 'RESERVED'] }, { pid: 'p2' }).code, ERR.PRICE, type);
    assert.equal(s.farm.wallet.coins, was);
  }
});

test('golden soil: the second painter of the same plots is asked before a dearer layer', () => {
  const s = rich();
  const ids = idsOf(s, 'plot').slice(0, 6);
  const [first, next] = GROWTH.soil.tiers.map((t) => t.coins * ids.length);
  must(s, 'enrichSoil', { ids, max: first, confirm: BIG });
  assert.equal(run(s, 'enrichSoil', { ids, max: first, confirm: BIG }, { pid: 'p2' }).code, ERR.PRICE);
  assert.ok(ids.every((id) => s.farm.objects[id].soil === 1));
  // half of them painted by the partner: it is still not what the finger saw
  const more = idsOf(s, 'plot').slice(3, 9);
  assert.equal(run(s, 'enrichSoil', { ids: more, max: first, confirm: BIG }, { pid: 'p2' }).code, ERR.PRICE);
  // fewer coins than the dearer layers cost: no layer nobody chose, and no question the wallet cannot answer
  s.farm.wallet.coins = next - 1;
  assert.equal(run(s, 'enrichSoil', { ids, max: first, confirm: BIG }, { pid: 'p2' }).code, ERR.NO_COINS);
  assert.ok(ids.every((id) => s.farm.objects[id].soil === 1));
  // the coins ran out under a stroke at the price it showed: as far as they go, as before
  const fresh = idsOf(s, 'plot').slice(10, 14);
  s.farm.wallet.coins = GROWTH.soil.tiers[0].coins * 2 + 1;
  must(s, 'enrichSoil', { ids: fresh, max: GROWTH.soil.tiers[0].coins * 4, confirm: BIG });
  assert.equal(fresh.filter((id) => s.farm.objects[id].soil === 1).length, 2);
});

test('two phones: the controller sends the price that is on the screen, the later one hears PRICE and nothing more is paid', async () => {
  const h = coopHarness();
  const all = [h.state, h.a.store.state, h.b.store.state];
  for (const s of all) { s.farm.xp = xpForLevel(30); s.farm.wallet.coins = 50_000_000; s.farm.inventory.planks = 90; s.farm.inventory.wooden_crate = 90; }
  const a = await fakeController(h.a);
  const b = await fakeController(h.b);
  for (const [type, args, paid] of [['buyMachine', { id: 'tractor' }, MACHINES.find((m) => m.id === 'tractor').tiers[0].coins], ['upgradeBarn', {}, nextBarnUpgrade(h.state).cost]]) {
    assert.ok(Object.hasOwn(ACTIONS[type].schema, 'max'));
    const rejects = [];
    const off = h.b.store.on('reject', (r) => rejects.push(r));
    const was = h.state.farm.wallet.coins;
    assert.equal(a.ctl.do(type, { ...args, confirm: BIG }).ok, true);
    assert.equal(b.ctl.do(type, { ...args, confirm: BIG }).ok, true);
    assert.equal(h.b.toServer.filter((m) => m.t === MSG.ACT && m.type === type).at(-1).args.max, paid);
    h.flush();
    assert.equal(was - h.state.farm.wallet.coins, paid, `${type}: one step, at the price on both screens`);
    assert.deepEqual(rejects.map((r) => r.code), [ERR.PRICE]);
    off?.();
  }
});

test('the question says what happened: the partner took this step, the next one costs so much (EN and BG)', async () => {
  const s = rich();
  must(s, 'buyMachine', { id: 'tractor', confirm: BIG }, { pid: 'p1' });
  const ask = (type, args) => {
    const { max: _m, ...free } = args;
    return softCopy('PRICE', { state: s, pid: 'p2', type, args, cost: dryCost(s, type, free, 'p2', T0), now: T0 });
  };
  const plots = idsOf(s, 'plot').slice(0, 6);
  must(s, 'enrichSoil', { ids: plots, confirm: BIG });
  for (const lang of ['en', 'bg']) {
    await setLang(lang);
    const step = ask('buyMachine', { id: 'tractor', max: 25_000 });
    const soil = ask('enrichSoil', { ids: plots, max: 24_000 });
    for (const c of [step, soil]) {
      assert.match(c.lead, new RegExp(s.players.p1.name));
      assert.doesNotMatch(`${c.title} ${c.lead} ${c.body} ${c.ok}`, /\{|undefined/);
    }
    assert.match(step.lead, /380.000/);
    assert.match(soil.lead, /72.000/);
    assert.notEqual(step.lead, soil.lead);
  }
  await setLang('en');
});
