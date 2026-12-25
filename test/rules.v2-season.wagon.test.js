// Version 2, mechanic M7: the merchant's wagon (shared/content/wagon.js, shared/rules/wagon-view.js, actions/wagon.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { must, run, plain } from './helpers.js';
import { farmAt } from './helpers/rules-goals.js';
import { at } from './helpers/v2-season.js';
import { WAGON, BREEDING, SEASONAL_TRACK, cloneTables, validateContent, eHours, xpForLevel, itemOf } from '../shared/content/index.js';
import { wagonDeals, wagonUnlocked, dealOf } from '../shared/rules/wagon-view.js';
import { backfill } from '../server/migrations.js';
import { validateState } from '../shared/rules/state.js';
import { dayOf, localAt } from '../shared/rules/coop.js';
import { feedText } from '../public/js/ui/feed.js';
import { coatColors } from '../public/js/render/animals-view.js';

const NOW = at(2026, 12, 23, 12);
const CONFIRM = { confirm: ['BIG_SPEND'] };
const DAY = 86_400_000;
function farm({ level = 29, coins = 5_000_000, seed = 4711 } = {}) {
  const s = farmAt(level);
  s.meta.farmSeed = seed;
  s.meta.tz = 'Europe/Sofia';
  s.farm.wallet.coins = coins;
  return s;
}
/** The newest day whose deal is of `kind`, seen from a moment when it is still on the wagon. */
function when(s, kind) {
  for (let d = 0; d < 8; d++) {
    const now = NOW + d * DAY;
    if (wagonDeals(s, now)[0].id === kind) return { now, deal: wagonDeals(s, now)[0] };
  }
  throw new Error(`no ${kind} in 8 days`);
}

test('the deals: today and the two days before, the same on both screens, after a restart and after a level-up', () => {
  const s = farm();
  const deals = wagonDeals(s, NOW);
  const day = dayOf(s, NOW);
  assert.deepEqual(deals.map((d) => [d.day, d.today, d.daysLeft]), [[day, true, 3], [day - 1, false, 2], [day - 2, false, 1]]);
  const twin = JSON.parse(JSON.stringify(s));               // the partner's copy, or the save after a restart
  assert.deepEqual(wagonDeals(twin, NOW), deals);
  twin.farm.xp = xpForLevel(30);
  assert.deepEqual(wagonDeals(twin, NOW).map((d) => [d.id, plain(d.give)]), deals.map((d) => [d.id, plain(d.give)]),
    'a level-up moves the price, never the deal');
  for (const d of deals) assert.equal(d.coins, eHours(29, WAGON.deals.find((k) => k.id === d.id).priceBp));
  assert.deepEqual(deals.map((d) => d.got), Array(3).fill({ p1: false, p2: false }));
});

test('the day turns at farm midnight, also across the clock change in spring', () => {
  const s = farm();
  for (const [y, m, d] of [[2026, 12, 24], [2027, 3, 28], [2027, 3, 29]]) {
    const midnight = at(y, m, d, 0);
    const before = wagonDeals(s, midnight - 1);
    const after = wagonDeals(s, midnight);
    assert.equal(after[0].day, before[0].day + 1);
    assert.deepEqual(after.slice(1).map((x) => x.day), before.slice(0, 2).map((x) => x.day));
    assert.deepEqual(after.slice(1).map((x) => x.give), before.slice(0, 2).map((x) => x.give));
  }
  assert.equal(localAt('Europe/Sofia', dayOf(s, NOW), 0), at(2026, 12, 23, 0));
});

test('every four days bring all four kinds; a piece comes back only after all the others; farms differ', () => {
  const s = farm();
  const from = dayOf(s, NOW) - (dayOf(s, NOW) % 4);
  const decor = [];
  const coats = [];
  for (let r = 0; r < 44; r++) {
    const round = [0, 1, 2, 3].map((k) => dealOf(s, from + r * 4 + k));
    assert.deepEqual(round.map((d) => d.id).sort(), ['coat', 'crates', 'decor', 'seeds']);
    decor.push(round.find((d) => d.id === 'decor').give.decor);
    coats.push(round.find((d) => d.id === 'coat').give.coat);
  }
  const pool = WAGON.deals.find((d) => d.id === 'decor').give.decor;
  for (let i = 0; i + pool.length <= decor.length; i += pool.length) {
    assert.equal(new Set(decor.slice(i, i + pool.length)).size, pool.length);
  }
  assert.equal(new Set(coats.slice(0, 4)).size, 4);
  const orders = new Set();
  for (let seed = 1; seed <= 20; seed++) {
    const f = farm({ seed });
    orders.add([0, 1, 2, 3].map((k) => dealOf(f, from + k).id).join());
  }
  assert.ok(orders.size > 8, `20 farms, ${orders.size} orders`);
});

test('each deal hands over what it says, for its price, and the farm stays valid', () => {
  for (const kind of ['seeds', 'crates', 'decor', 'coat']) {
    const s = farm();
    const { now, deal } = when(s, kind);
    const was = plain(s.farm);
    const ev = must(s, 'wagonBuy', { day: deal.day, ...CONFIRM }, { now }).tx.events;
    assert.equal(was.wallet.coins - s.farm.wallet.coins, deal.coins);
    assert.deepEqual([ev.find((e) => e.e === 'wagonBought').id, ev.find((e) => e.e === 'wagonBought').by], [kind, 'p1']);
    if (kind === 'seeds') assert.equal(s.farm.golden - was.golden, 3);
    if (kind === 'crates') {
      for (const [id, n] of Object.entries(deal.give.items)) {
        const have = (f) => (f.inventory[id] ?? 0) + (f.overflow[id] ?? 0);
        assert.equal(have(s.farm) - have(was), n);
      }
    }
    if (kind === 'decor') assert.equal((s.farm.storage[deal.give.decor] ?? 0) - (was.storage[deal.give.decor] ?? 0), 1);
    if (kind === 'coat') assert.deepEqual(plain(s.farm.track.coats), [deal.give.coat]);
    assert.deepEqual(validateState(s), []);
    assert.equal(wagonDeals(s, now)[0].got.p1, true);
  }
});

test('one each: the partner may take the same deal, nobody twice; three days on the wagon, then it is gone', () => {
  const s = farm();
  const [today] = wagonDeals(s, NOW);
  must(s, 'wagonBuy', { day: today.day, ...CONFIRM }, { now: NOW });
  assert.equal(run(s, 'wagonBuy', { day: today.day, ...CONFIRM }, { now: NOW }).code, 'ALREADY_DONE');
  must(s, 'wagonBuy', { day: today.day, ...CONFIRM }, { now: NOW, pid: 'p2' });
  assert.equal(run(s, 'wagonBuy', { day: today.day, ...CONFIRM }, { now: NOW, pid: 'p2' }).code, 'ALREADY_DONE');
  assert.equal(run(s, 'wagonBuy', { day: today.day + 1, ...CONFIRM }, { now: NOW }).code, 'NOT_FOUND', "tomorrow's");
  must(s, 'wagonBuy', { day: today.day - 2, ...CONFIRM }, { now: NOW });
  assert.equal(run(s, 'wagonBuy', { day: today.day - 3, ...CONFIRM }, { now: NOW }).code, 'NOT_FOUND', 'three days old');
  assert.deepEqual(Object.keys(s.farm.wagon.got).map(Number), [today.day - 2, today.day]);
  // a purchase two days on drops the days that left the wagon: the state never grows
  must(s, 'wagonBuy', { day: today.day + 2, ...CONFIRM }, { now: NOW + 2 * DAY });
  assert.deepEqual(Object.keys(s.farm.wagon.got).map(Number), [today.day, today.day + 2]);
  assert.deepEqual(validateState(s), []);
});

test('it asks before a big spend, and refuses without the coins or below its level', () => {
  const s = farm();
  const { now, deal } = when(s, 'coat');
  s.farm.wallet.coins = deal.coins * 2;                    // more than a quarter of the purse
  assert.equal(run(s, 'wagonBuy', { day: deal.day }, { now }).code, 'BIG_SPEND');
  s.farm.wallet.coins = deal.coins - 1;
  assert.equal(run(s, 'wagonBuy', { day: deal.day, ...CONFIRM }, { now }).code, 'NO_COINS');
  const low = farm({ level: WAGON.unlock - 1 });
  assert.equal(wagonUnlocked(low), false);
  assert.deepEqual(wagonDeals(low, NOW), []);
  assert.equal(run(low, 'wagonBuy', { day: dayOf(low, NOW), ...CONFIRM }, { now: NOW }).code, 'LOCKED');
  assert.equal(wagonDeals(farm({ level: WAGON.unlock }), NOW).length, 3);
});

test("a bought coat goes on an animal and back into the chest; the season's own coats are not for sale", () => {
  const s = structuredClone(JSON.parse(readFileSync(new URL('./fixtures/save-m1a-l12.json', import.meta.url), 'utf8')).state);
  backfill(s, { now: NOW, tz: 'Europe/Sofia' });
  s.farm.xp = xpForLevel(29);
  s.farm.wallet.coins = 5_000_000;
  assert.deepEqual(validateState(s), []);
  const { now, deal } = when(s, 'coat');
  must(s, 'wagonBuy', { day: deal.day, ...CONFIRM }, { now });
  const cow = Object.keys(s.farm.objects).sort().find((id) => s.farm.objects[id].def === 'cow');
  s.farm.objects[cow].coat = 'golden';                     // bred: it must come back
  must(s, 'coatWear', { id: cow, coat: deal.give.coat }, { now });
  assert.deepEqual([s.farm.objects[cow].coat, s.farm.objects[cow].bcoat, s.farm.track.coats.length], [deal.give.coat, 'golden', 0]);
  assert.deepEqual(validateState(s), [], 'an animal in a bought coat is a sound save');
  assert.deepEqual(validateState(JSON.parse(JSON.stringify(s))), []);
  must(s, 'coatWear', { id: cow, coat: 'golden' }, { now });
  assert.deepEqual([s.farm.objects[cow].coat, plain(s.farm.track.coats)], ['golden', [deal.give.coat]]);
  const season = new Set(BREEDING.seasonCoats.map((c) => c.id));
  assert.ok(WAGON.coats.every((c) => !season.has(c.id)));
  for (const c of WAGON.coats) assert.equal(coatColors('cow', c.id).mode, 2, `${c.id} is drawn dappled in its own colours`);
});

test('content: the whole pool can be used at the wagon\'s level, prices 0.25 to 1.5 hours, never Acorns; bad data is refused', () => {
  assert.ok(WAGON.unlock > SEASONAL_TRACK.unlock);
  assert.deepEqual(validateContent(cloneTables()), []);
  for (const d of WAGON.deals) {
    assert.ok(d.priceBp >= 2500 && d.priceBp <= 15_000);
    assert.ok(!('acorns' in d.give));
    // no deal can be sold on for more than it cost, at any level
    const worth = Object.entries(d.give.items ?? {}).reduce((n, [id, q]) => n + itemOf(id).sell * q, 0);
    assert.ok(worth < eHours(WAGON.unlock, d.priceBp) / 2, d.id);
  }
  for (const spoil of [(W) => { W.deals[1].give.items = { walnut_cookies: 1 }; }, (W) => { W.deals[2].give.decor = ['bench']; },
    (W) => { W.deals[3].give.coat = ['frost']; }, (W) => { W.deals[0].priceBp = 20_000; }, (W) => { W.coats[0].id = 'golden'; }]) {
    const t = cloneTables();
    spoil(t.rules.WAGON);
    assert.ok(validateContent(t).some((m) => m.includes('WAGON')));
  }
});

test('a damaged farm.wagon is reported; an old save without it is not', () => {
  const s = farm();
  for (const bad of [null, [], { got: { x: { p1: true } } }, { got: { 5: { p1: 1 } } }, { got: { 5: { p9x: true } } }, { got: {}, extra: 1 }]) {
    const t = JSON.parse(JSON.stringify(s));
    t.farm.wagon = bad;
    assert.ok(validateState(t).some((m) => m.includes('farm.wagon')), JSON.stringify(bad));
  }
  delete s.farm.wagon;
  assert.deepEqual(validateState(s), []);
});

test('the feed says what was bought, in English and in Bulgarian', async () => {
  const { __setForTest, __loadForTest } = await import('../public/js/i18n/index.js');
  await __loadForTest('bg');
  const s = farm();
  const lines = (lang) => {
    __setForTest(lang);
    return WAGON.deals.map((d) => {
      const def = d.give.decor?.[0] ?? d.give.coat?.[0];
      return feedText({ k: 'wagon', by: 'p1', at: NOW, n: 1, what: d.id, ...(def ? { def } : {}), c: 1000 }, s, 'p2').text;
    });
  };
  try {
    assert.deepEqual(lines('en'), [
      "bought from the merchant's wagon: 3 Golden Seeds", "bought from the merchant's wagon: 4 Wooden Crates and 12 Planks",
      "bought from the merchant's wagon: a Garden Gnome", "bought from the merchant's wagon: the Silver coat for one animal"]);
    const bg = lines('bg');
    assert.ok(bg.every((l) => l.startsWith('купи от каруцата на търговеца: ') && !/[A-Za-z{}]/.test(l)), bg.join('\n'));
  } finally { __setForTest('en'); }
});
