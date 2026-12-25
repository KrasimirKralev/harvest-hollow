// QA round 2 S-2: the Winter Lights page said "Every chore brings some: harvest, feed, water, make, deliver", and feeding 62
// animals or watering 95 plots brought no snowflake. They come with farm XP: the page names chores that earn it, no other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { must } from './helpers.js';
import { farmAt, runDue, put, MIN, HOUR } from './helpers/rules-goals.js';
import { placeDef, give, idsOf } from './helpers/rules.js';
import { feedOf } from '../shared/content/index.js';
import { dayOfCivil, localAt } from '../shared/rules/coop.js';
import { flakeXp } from '../shared/rules/event-view.js';
import yardEn from '../public/js/i18n/en/v2-yard.js';
import yardBg from '../public/js/i18n/bg/v2-yard.js';
import seasonEn from '../public/js/i18n/en/v2-season.js';
import seasonBg from '../public/js/i18n/bg/v2-season.js';
import firstEn from '../public/js/i18n/en/v2-first.js';
import firstBg from '../public/js/i18n/bg/v2-first.js';

const NOW = localAt('Europe/Sofia', dayOfCivil(2026, 12, 20), 12);

test('harvest, collect, make and deliver bring snowflakes; feeding and watering bring none', () => {
  const s = farmAt(12);
  s.farm.wallet.coins = 1_000_000;
  runDue(s, NOW);
  assert.equal(s.farm.event.id, 'winter_lights');
  const opts = { now: NOW, confirm: ['BIG_SPEND'] };
  const coop = placeDef(s, 'coop', opts);
  const mill = placeDef(s, 'feed_mill', opts);
  must(s, 'buyAnimal', { def: 'chicken', adult: true, home: coop, confirm: ['BIG_SPEND'] }, { now: NOW });
  const hen = idsOf(s, 'chicken')[0];
  const grow = put(s, 'plot', { crop: { def: 'pumpkin', plantedAt: NOW, readyAt: NOW + 8 * HOUR, by: 'p1', cycle: 0, cut: 0 } });
  const ripe = put(s, 'plot', { crop: { def: 'pumpkin', plantedAt: NOW - 9 * HOUR, readyAt: NOW - HOUR, by: 'p1', cycle: 0, cut: 0 } });
  give(s, 'chicken_feed', 5); give(s, 'wheat', 20);
  /** The festival's count in farm XP: whole flakes and what is on the way to the next. */
  const got = () => s.farm.event.n * flakeXp(s) + (s.farm.event.frac.p1 ?? 0);
  const brings = (type, args, now = NOW) => { runDue(s, now); const was = got(); must(s, type, args, { now }); return got() - was; };

  assert.equal(brings('tend', { id: hen }), 0, 'fed');
  assert.equal(brings('water', { id: grow }), 0, 'watered');

  assert.ok(brings('harvest', { id: ripe }) > 0, 'harvest');
  const eggs = s.farm.objects[hen].readyAt;
  assert.ok(brings('collect', { id: hen }, eggs) > 0, 'collect');
  const feed = feedOf('chicken_feed');
  must(s, 'craft', { id: mill, recipe: feed.id, confirm: ['RESERVED'] }, { now: eggs });
  assert.ok(brings('collectTray', { id: mill }, eggs + feed.ms + MIN) > 0, 'make, also feed');
  const later = eggs + feed.ms + 2 * MIN;
  runDue(s, later);
  const slot = Object.keys(s.farm.orders.slots).find((k) => s.farm.orders.slots[k].order);
  const { order } = s.farm.orders.slots[slot];
  for (const [item, n] of Object.entries(order.items)) give(s, item, n);
  assert.ok(brings('orderFill', { slot: Number(slot), n: order.n }, later) > 0, 'deliver');
});

test('no line about the snowflakes promises them for feeding, for watering or for every chore (EN and BG)', () => {
  const lines = (cat) => Object.entries(cat).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : Object.values(v).map((x) => [k, x])));
  const en = [yardEn, seasonEn, firstEn].flatMap(lines).filter(([k, v]) => /snowflake/i.test(v) || k === 'v2-yard.event.how');
  const bg = [yardBg, seasonBg, firstBg].flatMap(lines).filter(([k, v]) => /снежинк/i.test(v) || k === 'v2-yard.event.how');
  assert.ok(en.length >= 10 && bg.length >= 10);
  for (const [k, v] of en) assert.doesNotMatch(v, /chore|feed|water/i, `en ${k}`);
  for (const [k, v] of bg) assert.doesNotMatch(v, /всяка работа|хран|полив/i, `bg ${k}`);
});
