// 2.1: what the first levels lacked on a phone (a play test of 25 December): on the way to a level Grandma names the deed
// that brings it soonest; her arrow keeps its piece and steps aside for a chip instead of vanishing; a farmer alone is
// handed to the farm guide; the first sheets show one button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeFarm, T0 } from './helpers.js';
import { xpForLevel } from '../shared/content/index.js';
import * as TUT from '../public/js/ui/tutorial.js';
import { nextSystemCard } from '../shared/rules/actions/social.js';
import { V2_SINCE } from '../shared/content/features.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
function farm(level, { coins = 2000 } = {}) {
  const s = makeFarm({ players: ['p1'] });
  s.farm.xp = xpForLevel(level);
  s.farm.wallet.coins = coins;
  s.farm.orders = { ...(s.farm.orders ?? {}), slots: {} };
  for (const o of Object.values(s.farm.objects)) if (o.def === 'plot') o.crop = { def: 'wheat', plantedAt: T0 - 90_000, readyAt: T0 - 1000, by: 'p1' };
  return s;
}
const plots = (s) => Object.values(s.farm.objects).filter((o) => o.def === 'plot');

test('growDeed: at level 1 the field as before; from level 2 the better seed, taken with one button, then the sweep', () => {
  assert.equal(TUT.growDeed(farm(1), T0), null, 'Wheat is all there is');
  assert.equal(TUT.growDeed(farm(2), T0).crop, 'carrot');
  const s = farm(3);
  const d = TUT.growDeed(s, T0, { id: 'hand', crop: 'wheat', seeding: true });
  assert.deepEqual([d.kind, d.crop, d.held, d.target], ['seed', 'corn', false, null], 'her button, no arrow');
  const held = TUT.growDeed(s, T0, { id: 'hand', crop: 'corn', seeding: true });
  assert.equal(held.held, true);
  assert.equal(s.farm.objects[held.target.id].def, 'plot', 'the arrow goes to the field');
  plots(s)[0].crop = { def: 'corn', plantedAt: T0, readyAt: T0 + 600_000, by: 'p1' };
  assert.equal(TUT.growDeed(s, T0), null, 'it grows already: said once');
  assert.notEqual(TUT.growDeed(farm(3, { coins: 60 }), T0)?.crop, 'corn', 'never a seed the farm cannot pay for the whole field');
  assert.equal(TUT.growDeed(farm(4, { coins: 1e6 }), T0).crop, 'corn', 'an hour of Strawberries is no first evening');
});

test('growDeed: ready eggs first, then an order that can go', () => {
  const s = farm(3);
  s.farm.objects.c1 = { def: 'coop', x: 32, z: 34, rot: 0 };
  s.farm.objects.h1 = { def: 'chicken', home: 'c1', readyAt: T0 - 1, fedAt: T0 - 9e5 };
  s.farm.orders.slots = { 0: { availableAt: T0 - 1, order: { n: 1, items: { wheat: 6 }, coins: 11, xp: 1 }, pin: null, flag: null } };
  s.farm.inventory.wheat = 6;
  assert.deepEqual([TUT.growDeed(s, T0).kind, TUT.growDeed(s, T0).target.id], ['eggs', 'c1']);
  s.farm.objects.h1.readyAt = null;                          // collected: hungry
  s.farm.inventory.chicken_feed = 0;
  assert.equal(TUT.growDeed(s, T0).kind, 'order', 'no feed in the Barn: nothing to say about the hens');
  s.farm.inventory.chicken_feed = 2;
  assert.deepEqual([TUT.growDeed(s, T0).kind, TUT.growDeed(s, T0).target.id], ['feed', 'c1']);
  s.farm.objects.h1.readyAt = T0 + 60_000;
  assert.equal(TUT.growDeed(s, T0).kind, 'order');
  s.farm.inventory.wheat = 5;
  assert.equal(TUT.growDeed(s, T0).kind, 'seed');
});

test('while everything grows the arrow stands in the middle of the field, not on its corner', () => {
  const s = farm(1);
  for (const [i, o] of plots(s).entries()) o.crop = { def: 'wheat', plantedAt: T0, readyAt: T0 + 60_000 + i * 100, by: 'p1' };
  assert.equal(TUT.targetOf(s, { id: 'grow' }, T0).id, TUT.midPlot(s));
});

test('the arrow stays on the piece it showed while that is in sight', () => {
  const s = farm(2);
  for (const id of Object.keys(s.farm.objects)) if (/weed|rock|stone|log/.test(s.farm.objects[id].def)) delete s.farm.objects[id];
  s.farm.objects.w1 = { def: 'weed', x: 10, z: 10 };
  s.farm.objects.w2 = { def: 'weed', x: 14, z: 10 };
  const see = (cx, last) => ({ toScreen: (x) => ({ x: 180 + (x - cx) * 40, y: 320, visible: true }), w: 360, h: 640, hud: [], last });
  assert.equal(TUT.debrisTarget(s, see(10.5)), 'w1');
  assert.equal(TUT.debrisTarget(s, see(13.5)), 'w2', 'nearer the middle now');
  assert.equal(TUT.debrisTarget(s, see(13.5, 'w1')), 'w1', 'and still she means the first');
  assert.equal(TUT.debrisTarget(s, see(24, 'w1')) === 'w1', TUT.debrisTarget(s, see(24)) === 'w1', 'out of sight: chosen anew');
});

test('the arrow has four ways round a chip; it hides only when none is free', () => {
  const chip = { left: 40, right: 320, top: 100, bottom: 160 };
  const ways = [[260, 165, 0], [260, 165, 180], [260, 165, 90], [260, 165, -90]];
  assert.equal(TUT.arrowWay(ways, [chip], { w: 360, h: 640 })[2], 180, 'from below, under the chip');
  const src = read('public/js/ui/tutorial.js');
  assert.match(src, /arrowWay\(ways, \[card, cr\]/, 'the placement asks for a way clear of her card and of the chip');
});

test('a farmer alone is over with her at level 4: the farm guide comes then, not at level 6', () => {
  const s = farm(4);
  s.players.p1.joinedAt = V2_SINCE;
  s.players.p1.seen = { ...(s.players.p1.seen ?? {}), cards: {} };
  s.players.p1.play = { ...s.players.p1.play, n: 20, card: 0 };
  assert.notEqual(nextSystemCard(s, 'p1', { now: T0 }), 'farm_guide', 'she still teaches');
  s.players.p1.play.card = 20;
  assert.equal(nextSystemCard(s, 'p1', { now: T0, coachOver: true }), 'farm_guide', 'at once, whenever the last card was');
});

test('the first sheets: no extra slot for sale below level 4, no Machine Shed over the first Wheat', () => {
  assert.match(read('public/js/ui/panels/building.js'), /const moreSlots = \(v\) => v\.nextCost !== null && levelOf\(ctx\.store\.state\) >= 4;/);
  assert.equal((read('public/js/ui/panels/building.js').match(/slots\.append\(buySlot\(v\)\)/g) ?? []).length, 2);
  assert.equal((read('public/js/ui/panels/building.js').match(/if \(moreSlots\(v\)\)/g) ?? []).length, 2, 'both rows, empty and busy: Make never moves');
  assert.match(read('public/js/ui/panels/market.js'), /levelOf\(st\(\)\) >= 6 \? shedTile\(ctx\) : null/);
});

test('a building step was skipped: the step that needs the building asks for it, on her card and with the arrow', () => {
  const s = farm(2);
  for (const id of Object.keys(s.farm.objects)) if (/coop|feed_mill|chicken/.test(s.farm.objects[id].def)) delete s.farm.objects[id];
  assert.equal(TUT.buildStepOf(s, { step: { id: 'feed_hens' } }), 'coop');
  assert.equal(TUT.buildStepOf(s, { step: { id: 'make_feed' } }), 'feed_mill');
  assert.match(TUT.targetOf(s, { id: 'feed_hens' }, T0).ui, /data-def="coop"/);
  s.farm.objects.c1 = { def: 'coop', x: 32, z: 34, rot: 0 };
  assert.equal(TUT.buildStepOf(s, { step: { id: 'feed_hens' } }), null);
  assert.equal(TUT.targetOf(s, { id: 'feed_hens' }, T0).id, 'c1');
});

test('"Show the guide again" is there only while she has something to teach; hidden she goes on where she was', () => {
  const s = farm(4);
  s.farm.tut = { s: 2, t: 3, n: 0, fin: { fields: 'p1', barnyard: 'p1' } };
  s.players.p1.tut = { track: null, i: 0, n: 0, skip: true };
  assert.equal(TUT.canTeach(s, 'p1'), false, 'a farmer alone after the Apple Tree: the farm guide instead');
  s.farm.tut = { s: 2, t: 0, n: 0, fin: { fields: 'p1' } };
  assert.equal(TUT.canTeach(s, 'p1'), true, 'the animals are left');
  s.farm.xp = xpForLevel(6);
  assert.equal(TUT.canTeach(s, 'p1'), false, 'from level 6 she is retired');
  const src = read('public/js/ui/tutorial.js');
  assert.match(src, /if \(!\(hidden && coachStep\(st, store\.pid\)\) && canTeach\(st, store\.pid\)\) S\.controller\.do\('tutRestart', \{\}\);/);
  assert.match(src, /do\('tutSkip', \{ all: 'yes' \}\);[\s\S]{0,160}kv\.set\(hiddenKey\(\), true\);/, 'the end is the end');
  assert.match(src, /!c\.unassigned && ACTIONS\.tutSkip/, 'no step to skip before the first deed');
});

test('two farmers: "Make Chicken Feed" with no Wheat in the Barn sends her arrow to the field', () => {
  const s = farm(1);
  s.farm.objects.m1 = { def: 'feed_mill', x: 30, z: 29, rot: 0, slots: 3, queue: [], made: 0 };
  const c = { step: { id: 'make_feed' }, have: 0, need: 1 };
  s.farm.inventory.wheat = 2;
  const f = TUT.noWheat(s, c, T0);
  assert.equal(f.key, 'first.coach.noWheat');
  assert.equal(s.farm.objects[f.target.id].def, 'plot');
  s.farm.inventory.wheat = 3;
  assert.equal(TUT.noWheat(s, c, T0), null, 'enough: her own words');
  s.farm.inventory.wheat = 0;
  s.farm.objects.m1.queue = [{ r: 'chicken_feed', e: T0 + 60_000 }];
  assert.equal(TUT.noWheat(s, c, T0), null, 'it cooks: the Wheat is in it');
  delete s.farm.objects.m1;
  assert.equal(TUT.noWheat(s, c, T0), null, 'no Feed Mill yet: that comes first');
  assert.equal(TUT.noWheat(s, { step: { id: 'harvest_wheat' }, have: 0, need: 4 }, T0), null);
});

test('her card closed from its own menu leaves no arrow hidden behind it', () => {
  const src = read('public/js/ui/tutorial.js');
  const close = src.slice(src.indexOf('function closeCoach()'), src.indexOf('function closeCoach()') + 500);
  assert.match(close, /menuOpen = false;/);
  assert.match(close, /classList\.remove\('under-menu'\)/);
});
