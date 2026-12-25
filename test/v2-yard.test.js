// Version 2, the yard lane: where the machines, the wagon, the village's site and Winter Lights stand, and what the
// Winter Lights, merchant and Today panels say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeFarm } from './helpers/rules.js';
import { CONTENT, WAGON, FESTIVAL_RULES, xpForLevel } from '../shared/content/index.js';
import { EXPANSIONS } from '../shared/content/expansions.js';
import { yardLayout, YARD_ITEMS, YARD } from '../public/js/render/yard-layout.js';
import { yardModel, townStage, YARD_PANEL } from '../public/js/render/yard-view.js';
import { landTiles, saleSigns } from '../public/js/render/ground.js';
import { winterNow } from '../public/js/game/yard.js';
import { todayView, eventBadge } from '../public/js/ui/panels/yard-model.js';
import { bookPageOf, bookGroupOf } from '../public/js/ui/layout.js';
import { builtPart } from '../public/js/ui/panels/town.js';

const WINTER = Date.UTC(2026, 11, 24, 10);
const SUMMER = Date.UTC(2026, 6, 10, 10);
const farm = (level = 1) => { const s = makeFarm(); s.farm.xp = xpForLevel(level) + 5; return s; };
const open = (s, extra = {}) => { s.farm.event = { ...s.farm.event, id: 'winter_lights', y: 2026, ...extra }; return s; };

test('every thing has a place outside the fence on every size of farm, and it stays put while nothing is bought', () => {
  const s = farm(20);
  const first = s.farm.expansions.slice();
  const ids = EXPANSIONS.map((e) => e.id).filter((id) => !first.includes(id));
  for (let k = 0; k <= ids.length; k++) {
    s.farm.expansions = [...first, ...ids.slice(0, k)];
    const L = yardLayout(s);
    const land = landTiles(s.farm.expansions);
    const spots = Object.values(L.spots);
    assert.equal(spots.length, YARD_ITEMS.length, `all things placed with ${k} pieces of land`);
    const at = (x, z) => (x < 0 || z < 0 || x >= 64 || z >= 64 ? 0 : land[Math.floor(z) * 64 + Math.floor(x)]);
    for (const p of spots) assert.ok(at(p.x, p.z) !== 1, `${p.id} stands on the farm's own land (${k})`);
    for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
      const d = Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z);
      assert.ok(d >= (spots[i].w + spots[j].w) / 2 - 1e-6, `${spots[i].id} and ${spots[j].id} overlap (${k})`);
    }
    for (const sg of saleSigns(s.farm.expansions)) for (const p of spots) assert.ok(Math.hypot(sg.x - p.x, sg.z - p.z) > YARD.sign * 0.8, `${p.id} hides a sale sign (${k})`);
    assert.strictEqual(yardLayout(s), L, 'the same farm: the same answer, not a new one');
  }
});

test('the road shows what the farm has: lights for everyone in the window, nothing of it in summer', () => {
  assert.equal(winterNow(farm(), SUMMER), null);
  assert.equal(winterNow(farm(), WINTER).daysLeft, 39);
  assert.equal(winterNow(farm(), Date.UTC(2027, 0, 31, 10)).daysLeft, 1, 'the last day counts');
  const low = yardModel(farm(1), WINTER);
  assert.deepEqual([low.lights, low.event, low.wagon, low.town], [true, false, false, null]);
  const s = open(farm(WAGON.unlock));
  s.farm.machines = { tractor: { tier: 2, by: 'p1' } };
  const m = yardModel(s, WINTER);
  assert.deepEqual([m.lights, m.event, m.wagon, m.machines.tractor], [true, true, true, 2]);
  assert.equal(yardModel(s, SUMMER).lights, false);
  assert.deepEqual([YARD_PANEL.lantern, YARD_PANEL.snowman, YARD_PANEL.wagon, YARD_PANEL.town], ['event', 'event', 'wagon', 'town']);
});

test('the village site grows with what is in, and the panel\'s picture fills with it', () => {
  const cur = (got, paid, buildAt) => ({ goods: [{ item: 'wheat', qty: 10, got }], coins: 100, paid, ...(buildAt ? { buildAt } : {}) });
  assert.deepEqual([townStage(cur(0, 0), 0), townStage(cur(1, 0), 0), townStage(cur(10, 0), 0), townStage(cur(10, 60), 0), townStage(cur(10, 100, 5), 0)], [0, 1, 2, 3, 4]);
  assert.equal(builtPart({ stage: 'gathering', goods: [{ qty: 10, given: 5 }], need: 100, funded: 50 }), 0.5);
  assert.equal(builtPart({ stage: 'building', goods: [], need: 1, funded: 0 }), 1);
});

test('Today lists only what is open, counts what is ready, and goes quiet once it is done', () => {
  const young = todayView(farm(1), 'p1', WINTER);
  assert.deepEqual([young.wagon, young.event, young.ready], [null, null, young.gift && !young.gift.claimed ? 1 : 0]);
  const s = open(farm(WAGON.unlock), { n: 35 });
  const v = todayView(s, 'p1', WINTER);
  assert.equal(v.event.claimable, 2, 'steps 1 and 2 are reached');
  assert.equal(v.event.prize.n, 1, 'the lowest first');
  assert.ok(v.event.snow && v.wagon.today && !v.wagon.mine);
  assert.equal(v.ready, (v.gift && !v.gift.claimed ? 1 : 0) + 3);
  assert.equal(eventBadge(s, 'p1', WINTER), '3');
  s.farm.event.got = { 1: 'p1', 2: 'p2' };
  s.farm.event.snow = { n: FESTIVAL_RULES.snowman.parts, by: ['p1', 'p2', 'p1'], at: { p1: 1, p2: 1 } };
  assert.equal(eventBadge(s, 'p1', WINTER), null, 'a badge says something is ready, never that something was missed');
});

test('the Farm book: the village is no animal, and every prize has its picture', async () => {
  assert.equal(bookPageOf(bookGroupOf('town')), 'farm');
  assert.equal(bookPageOf(bookGroupOf('pets')), 'farm');
  assert.equal(bookPageOf('settings'), 'you');
  const fs = await import('node:fs');
  for (const step of CONTENT.festivals.get('winter_lights').ladder) {
    const pic = step.give.decor ?? step.give.hat ?? 'acorns';
    assert.ok(fs.existsSync(new URL(`../public/assets/icons/${pic}.png`, import.meta.url)), `${pic}.png`);
  }
});

test('a reached prize says so once, from the confirmed event; the hello stops ticking on a farm with no festival', async () => {
  const { installYard } = await import('../public/js/ui/panels/yard.js');
  const run = (state, now) => {
    const on = {};
    const toasts = [];
    const opened = [];
    const store = { state, pid: 'p1', now: () => now, on: (k, fn) => { (on[k] ??= []).push(fn); return () => {}; } };
    const ui = { panels: { register: () => () => {}, badge: () => {}, isOpen: () => false, top: () => null, open: (id, args) => opened.push([id, args]) }, toast: (m, o) => toasts.push([m(), o]) };
    return { off: installYard(ui, { store }), toasts, opened, say: (k, ev) => { for (const fn of on[k] ?? []) fn({ ev, by: 'p1' }); } };
  };
  const real = { set: globalThis.setInterval, clear: globalThis.clearInterval };
  const live = new Map();
  let id = 0;
  globalThis.setInterval = (fn, ms) => { live.set(++id, { fn, ms }); return id; };
  globalThis.clearInterval = (i) => { live.delete(i); };
  try {
    const w = run(open(farm(20)), WINTER);
    w.say('fx', { e: 'eventStep', step: 1 });
    assert.equal(w.toasts.length, 0, 'the guess on the actor\'s own screen says nothing');
    w.say('celebrate', { e: 'eventStep', step: 1 });
    assert.equal(w.toasts.length, 1);
    w.toasts[0][1].action.fn();
    assert.deepEqual(w.opened, [['event', { claim: 1 }]]);
    w.off();
    const ticks = () => [...live.values()].filter((x) => x.ms === 3000);
    assert.equal(ticks().length, 0, 'gone with the panels');
    const s = farm(1);
    const f = run(s, SUMMER);
    for (const x of ticks()) x.fn();
    assert.equal(ticks().length, 0, 'summer: nothing ticks');
    f.off();
  } finally { globalThis.setInterval = real.set; globalThis.clearInterval = real.clear; }
});
