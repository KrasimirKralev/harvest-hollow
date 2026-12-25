// Version 2, lane first: the first glance. What a stranger met in the first minutes on a phone, as rules that hold:
// the arrow on the middle of the field, "Build it" on Grandma's card, names whole on the screen, one strong Deliver,
// a new building never in front of the field, and the calm "Plant all" on a field nobody planted.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './ui-qa2-dom.js';

const document = installDom();
document.documentElement = { lang: 'en' };
globalThis.window ??= globalThis;
const heard = {};
globalThis.addEventListener = (type, fn) => { (heard[type] ??= []).push(fn); };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.innerWidth = 390;
globalThis.innerHeight = 844;
const { makeFarm, T0 } = await import('./helpers.js');
const { farmAt } = await import('./helpers/rules-goals.js');
const { midPlot, buildStepOf, nameChipFits, nameAsk, fullBarn, bringDue, lineKeyOf, BUILD_STEPS } = await import('../public/js/ui/tutorial.js');
const { coversPlots } = await import('../public/js/game/controller.js');
const { keepWhole } = await import('../public/js/render/name-tags.js');
const { bestReady } = await import('../public/js/ui/panels/orders.js');
const { durationText } = await import('../public/js/ui/panels/model.js');
const { bareField, createBareField, IDLE } = await import('../public/js/ui/bare-field.js');
const { footAbove } = await import('../public/js/ui/toasts.js');

const plotsOf = (s) => Object.entries(s.farm.objects).filter(([, o]) => o.def === 'plot');

test('the arrow points at a plot in the middle of the field, and at the nearest one that fits the step', () => {
  const s = makeFarm();
  const all = plotsOf(s).map(([, o]) => o);
  const [x0, x1] = [Math.min(...all.map((o) => o.x)), Math.max(...all.map((o) => o.x))];
  const [z0, z1] = [Math.min(...all.map((o) => o.z)), Math.max(...all.map((o) => o.z))];
  const mid = s.farm.objects[midPlot(s)];
  assert.ok(mid.x > x0 && mid.x < x1 && mid.z > z0 && mid.z < z1, 'never a plot on the edge');
  const corner = plotsOf(s).find(([, o]) => o.x === x0 && o.z === z0)[0];
  assert.equal(midPlot(s, (o) => o === s.farm.objects[corner]), corner, 'the only one that fits');
  assert.equal(midPlot(s, () => false), null);
});

test('"Build it": only for a piece that costs nothing (free, or waiting in the tray) and does not stand yet', () => {
  const s = farmAt(4);
  const step = (id) => ({ step: { id }, have: 0, need: 1, waiting: false });
  const none = (def) => { for (const [id, o] of Object.entries(s.farm.objects)) if (o.def === def) delete s.farm.objects[id]; };
  none('coop');
  assert.equal(buildStepOf(s, step('place_coop')), 'coop');
  assert.equal(buildStepOf(s, { ...step('place_coop'), waiting: true }), null);
  assert.equal(buildStepOf(s, step('sell_wheat')), null);
  none('apple_tree');
  s.farm.storage = {};
  assert.equal(buildStepOf(s, step('apple_tree')), null, 'an Apple Tree from the shop costs coins: her button never spends');
  s.farm.storage = { apple_tree: 1 };
  assert.equal(buildStepOf(s, step('apple_tree')), 'apple_tree');
  s.farm.objects.x1 = { def: 'coop', x: 5, z: 5, rot: 0 };
  assert.equal(buildStepOf(s, step('place_coop')), null, 'it stands');
});

test('her card stays two lines on a phone: "Name your farm" never on it, asked once in a calm stretch; short words for the long steps', () => {
  const c = (id) => ({ step: { id }, have: 0, need: 1, waiting: false });
  assert.deepEqual(['plant_wheat', 'harvest_wheat', 'sell_wheat', 'first_order', 'clear_weeds', 'make_feed', 'feed_hens', ...Object.keys(BUILD_STEPS)]
    .filter((id) => nameChipFits(c(id), true)), []);
  const s = farmAt(2);
  s.farm.coop = { ...s.farm.coop, named: false };
  s.farm.stats['harvest.wheat'] = 3;
  assert.equal(nameAsk(s, { have: 31 }), true, 'on the way to level 3');
  assert.equal(nameAsk(s, null), false, 'never while a step has the farmer');
  assert.equal(nameAsk({ ...s, farm: { ...s.farm, coop: { named: true } } }, { have: 31 }), false);
  assert.equal(nameAsk({ ...s, farm: { ...s.farm, xp: 3 } }, { have: 3 }), false, 'not in the first minutes');
  assert.equal(nameChipFits(c('make_feed')), true, 'a desktop has the room');
  assert.equal(nameChipFits(c('harvest_wheat')), false);
  for (const id of ['sell_wheat', 'first_order', 'feed_hens', 'golden_hour']) assert.equal(lineKeyOf(c(id)), `first.coach.${id}`);
});

test('a Barn that can take nothing more: her words and the arrow go to the Market, not to a tap that is refused', () => {
  const s = farmAt(3);
  const mill = { step: { id: 'make_feed' }, have: 0, need: 1, waiting: false };
  s.farm.objects.m1 = { def: 'feed_mill', x: 5, z: 5, rot: 0, queue: [{ r: 'chicken_feed', s: T0 - 9000, e: T0 - 1 }] };
  s.farm.inventory = { wheat: 100 };
  s.farm.overflow = {};
  assert.equal(fullBarn(s, mill, T0), null, 'room: she says "tap it"');
  s.farm.inventory.wheat = 5000;
  assert.equal(fullBarn(s, mill, T0).key, 'first.coach.barnFull');
  assert.equal(fullBarn(s, mill, T0).target.ui, '[data-dock="market"]');
  assert.equal(fullBarn(s, { ...mill, step: { id: 'sell_wheat' } }, T0), null, 'selling is the way out already');
  assert.equal(fullBarn(s, { ...mill, step: { id: 'clear_weeds' } }, T0), null);
  const wait = fullBarn(s, { ...mill, waiting: 4 }, T0);
  assert.ok(wait.need > 0 && wait.have >= 0, 'the way to a level keeps its count');
  assert.equal(nameAsk(s, wait), false, 'no farm name asked over it');
});

test('the view goes to a new step\'s place once, and never back to one the farmer has seen', () => {
  const unseen = { step: 'clear_weeds', at: 1000 };
  assert.equal(bringDue(unseen, 1500, false), 'wait');
  assert.equal(bringDue(unseen, 2300, false), 'go');
  assert.equal(bringDue({ step: 'x', at: 1000, touch: true }, 2300, false), 'go');
  assert.equal(bringDue({ step: 'x', at: 1000, touch: false }, 2300, false), 'drop', 'never under a mouse: it took the click meant for the Coop');
  const seen = { step: 'make_feed', at: 1000 };
  assert.equal(bringDue(seen, 1050, true), 'wait', 'a view still on its way may pass over it');
  assert.equal(bringDue(seen, 1500, false), 'drop', 'it was in sight and the farmer looked away');
  assert.equal(bringDue({ step: 'x', at: 1000, seen: 1100 }, 1200, false), 'wait');
  assert.equal(bringDue({ step: 'x', at: 1000, seen: 1100 }, 1500, true), 'drop');
  const from = { x: 40, z: 40 };
  assert.equal(bringDue({ step: 'x', at: 1000, from }, 2400, false, { x: 40.4, z: 40 }), 'go');
  assert.equal(bringDue({ step: 'x', at: 1000, from }, 1600, false, { x: 52, z: 40 }), 'drop', 'somebody moved the view since: it stays');
});

test('a building goes where it does not stand between the eye and the field', () => {
  const plots = [{ x: 10, z: 10 }, { x: 11, z: 10 }];
  assert.equal(coversPlots({ x: 12, z: 12, w: 2, d: 2 }, plots), true, 'right in front, towards the eye');
  assert.equal(coversPlots({ x: 6, z: 6, w: 2, d: 2 }, plots), false, 'behind them');
  assert.equal(coversPlots({ x: 20, z: 2, w: 2, d: 2 }, plots), false, 'beside them');
  assert.equal(coversPlots({ x: 24, z: 24, w: 2, d: 2 }, plots), false, 'in front, too far to cover');
});

test('a name is whole on the screen and never under the button column', () => {
  const bars = { right: 68, side: [101, 209] };
  assert.equal(keepWhole(200, 300, 20, 390, bars), 200, 'room on both sides: over the head');
  assert.equal(keepWhole(385, 300, 20, 390, bars), 366, 'the right edge');
  assert.equal(keepWhole(3, 300, 20, 390, bars), 22, 'the left edge');
  assert.equal(keepWhole(370, 130, 20, 390, bars), 298, 'beside Harvey');
  assert.equal(keepWhole(370, 101, 20, 390, bars), 366, 'above the column');
  assert.equal(keepWhole(370, 130, 20, 390), 366, 'no bars known: the edge only');
});

test('the board has one strong Deliver: the ready order that pays best, Acorns first', () => {
  const s = farmAt(9);
  s.farm.inventory.wheat = 50;
  const o = (i, coins, extra = {}) => ({ i, order: { items: { wheat: 6 }, coins, xp: 1, ...extra } });
  assert.equal(bestReady(s, [o(0, 19), o(1, 28), o(2, 11)]), 1);
  assert.equal(bestReady(s, [o(0, 19), o(2, 11, { golden: { acorns: 1 } })]), 2);
  assert.equal(bestReady(s, [{ i: 0, order: { items: { wheat: 900 }, coins: 999, xp: 1 } }, o(1, 5), { i: 3, order: null }]), 1, 'what is not ready does not count');
  assert.equal(bestReady(s, [{ i: 0, order: { items: { wheat: 900 }, coins: 999, xp: 1 } }]), null);
});

test('a craft time under a minute is said in seconds (it read "0 min")', () => {
  assert.equal(durationText(10_000), '10 sec');
  assert.equal(durationText(300_000), '5 min');
});

test('a message that would climb off the top of the screen: the climb itself is what the column asks about', () => {
  // the tool column of a phone on its side, across the message's width: 389 px of screen, a 47 px line
  const boxes = [{ left: 53, right: 125, top: 54, bottom: 324 }];
  assert.ok(footAbove(289, 47, 55, 725, boxes) - 47 < 0, 'across the tools there is no room above them');
  assert.equal(footAbove(289, 47, 135, 725, boxes), 289, 'right of the tools it stays where it is (css/mobile.css)');
});

// ---- the bare field --------------------------------------------------------------------------------------------------

function field(bare) {
  document.body.replaceChildren();
  document.body.classList ??= { contains: () => false };
  const hud = document.createElement('div');
  hud.id = 'hud';
  document.body.append(hud);
  document.querySelector = (q) => document.body.querySelector(q);
  const s = makeFarm();
  const ids = plotsOf(s).map(([id]) => id);
  ids.slice(bare).forEach((id) => { s.farm.objects[id].crop = { def: 'wheat', plantedAt: T0, readyAt: T0 + 60_000, by: 'p1', cycle: 0 }; });
  const log = [];
  let top = null;
  const S = {
    store: { state: s, pid: 'p1', now: () => T0, on: () => () => {}, subscribe: () => () => {} },
    view: { toScreen: () => ({ x: 200, y: 420, visible: true }), insets: { top: 150, right: 68, bottom: 92, left: 0 } },
    // the controller's real shapes: `fishing` and `interior` are always objects
    controller: { fingerDown: false, tool: { id: 'hand', build: null }, fishing: { active: false }, interior: { inside: false }, riding: false },
    ui: { panels: { top: () => top }, openPlant: (a) => log.push(a) },
    tutorial: { active: () => false },
  };
  return { s, S, log, hud, panel: (x) => { top = x; } };
}

test('bareField: more than half of the plots, three at least', () => {
  const { s } = field(16);
  const n = plotsOf(s).length;
  assert.equal(bareField(s).n, n);
  assert.equal(bareField(field(n / 2).s), null, 'half a field is being worked on');
  assert.equal(bareField(field(n / 2 + 1).s).n, n / 2 + 1);
  assert.equal(bareField(field(0).s), null);
  // the strip it opens plants every bare plot, the glasshouse's too: the same number, the button stands outside
  s.farm.objects.g1 = { def: 'plot', x: 40, z: 40, rot: 0, crop: null, gh: 'g0' };
  assert.equal(bareField(s).n, n + 1);
  assert.notEqual(bareField(s).id, 'g1');
});

test('it asks after a quiet while, any touch sends it away for a minute, a tap opens the seeds for every bare plot', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  let ms = 50_000;
  const clock = mock.method(performance, 'now', () => ms);
  const pass = (t) => { for (let k = 0; k < t; k += 1000) { ms += 1000; mock.timers.tick(1000); } };
  try {
    const f = field(16);
    const b = createBareField(f.S);
    pass(IDLE.idleMs - 1000);
    assert.equal(b.shown, false, 'not at once');
    pass(2000);
    assert.equal(b.shown, true);
    assert.match(b.el.textContent, /^Plant all 16$/);
    for (const fn of heard.pointerdown) fn({ target: f.hud });
    assert.equal(b.shown, false, 'a touch on the farm: the farmer is back');
    pass(IDLE.againMs - 2000);
    assert.equal(b.shown, false, 'it does not nag');
    pass(3000);
    assert.equal(b.shown, true);
    b.el.click();
    assert.deepEqual(f.log, [{ all: true }]);
    assert.equal(b.shown, false);
    // it waits while anything else has the farmer
    pass(IDLE.againMs + 2000);
    assert.equal(b.shown, true);
    f.panel('market');
    pass(1000);
    assert.equal(b.shown, false, 'a panel opened');
    f.panel(null);
    f.S.controller.tool.build = { def: 'coop' };
    pass(IDLE.againMs + 2000);
    assert.equal(b.shown, false, 'a building in hand');
    f.S.controller.tool.build = null;
    pass(1000);
    assert.equal(b.shown, true);
    f.S.view.toScreen = () => ({ x: 200, y: 100, visible: true });
    pass(1000);
    assert.equal(b.shown, false, 'the field went under the top bar');
  } finally { clock.mock.restore(); mock.timers.reset(); }
});
