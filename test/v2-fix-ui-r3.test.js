// Version 2, QA round 3, the ui area (docs/agent-notes/v2-fix-ui.md "QA round 3"): what opens by itself waits for a free hand,
// the lines after a flight come one after another, a slider stays, a tick is a tick.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { coopHarness } from './helpers.js';
import { xpForLevel } from '../shared/content/index.js';
import { resetGrid } from '../shared/rules/grid.js';
import { installDom, textOf } from './ui-qa2-dom.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); } };
globalThis.addEventListener ??= () => {};
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

function field(h, n, crop, level = 12) {
  const s = h.state;
  s.farm.xp = xpForLevel(level);
  s.farm.wallet.coins = 500_000;
  const proto = Object.values(s.farm.objects).find((o) => o.def === 'plot');
  for (const [id, o] of Object.entries(s.farm.objects)) if (o.def === 'plot') delete s.farm.objects[id];
  for (let i = 0; i < n; i++) s.farm.objects[`pt${String(i).padStart(3, '0')}`] = { ...structuredClone(proto), x: 20 + (i % 10), z: 20 + Math.floor(i / 10), cycle: 0, crop: crop(i) };
  resetGrid(s);
  for (const c of [h.a, h.b]) { c.store.reset(h.welcome(c)); c.toClient.length = 0; c.toServer.length = 0; }
  return h;
}
const wheat = (now, ripe = true) => ({ def: 'wheat', plantedAt: now - 9e6, readyAt: ripe ? now - 1000 : now + 35 * 60_000 + 46_000, by: 'p1', cycle: 0, cut: 0 });

/** A shell with a stack of sheets, a hand and a clock: what createIdle asks. */
async function idleRig() {
  const { createIdle } = await import('../public/js/ui/idle.js');
  const heard = {};
  const g = { top: null, held: false, clock: 1e6, tool: { id: 'hand', seeding: false, build: null }, stroke: null };
  const win = { addEventListener: (type, fn) => { heard[type] = fn; }, document: { body: { classList: { contains: () => false } }, activeElement: null } };
  const ui = { panels: { top: () => g.top }, get momentsHeld() { return g.held; } };
  const idle = createIdle({ ui, controller: { get tool() { return g.tool; }, get stroke() { return g.stroke; } }, win, now: () => g.clock });
  const pass = (ms) => { for (let i = 0; i < ms; i += 100) { g.clock += 100; mock.timers.tick(100); } };
  return { g, idle, win, pass, touch: (id = 'world') => heard.pointerdown({ type: 'pointerdown', target: { id }, buttons: 1 }) };
}

test('R3-1, D3-1, D3-2: a sheet that opens by itself waits for the finger, the hand and the sheet on top, and then comes', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    const { g, idle, win, pass, touch } = await idleRig();
    const came = [];
    idle.when('recap', () => came.push('at once'));
    assert.deepEqual(came, ['at once'], 'a farmer who does nothing waits for nothing');

    // the object in the hand: for as long as it is there
    g.tool = { id: 'hammer', seeding: false, build: { def: 'flower_bed' } };
    assert.equal(idle.why(), 'build');
    idle.when('fair', () => came.push('fair'));
    pass(60_000);
    assert.equal(came.length, 1);
    g.tool = { id: 'hand', seeding: false, build: null };
    pass(900);
    assert.equal(came.at(-1), 'fair');

    // seeds: while they are used, not for ever (a phone's hand keeps the last ones)
    g.tool = { id: 'hand', seeding: true, build: null };
    touch('hud');
    assert.equal(idle.why(), 'hand');
    idle.when('duel', () => came.push('duel'));
    pass(8000);
    assert.equal(came.at(-1), 'fair');
    pass(6000);
    assert.equal(came.at(-1), 'duel');

    // the finger: between two strokes too
    g.tool = { id: 'hand', seeding: false, build: null };
    touch();
    idle.when('fair', () => came.push('fair 2'));
    for (let i = 0; i < 5; i++) { pass(1500); touch(); }
    assert.equal(came.at(-1), 'duel');
    pass(3500);
    assert.equal(came.at(-1), 'fair 2');

    // a word half typed, a flight that has the stage
    win.document.activeElement = { tagName: 'INPUT', type: 'text' };
    assert.equal(idle.why(), 'typing');
    win.document.activeElement = null;
    g.held = true;
    assert.equal(idle.why(), 'show');
  } finally { mock.timers.reset(); }
});

test('D3-1: one sheet at a time, the results first; the Fair\'s own sheet lets them through', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    const { g, idle, pass } = await idleRig();
    const came = [];
    const open = (name) => () => { came.push(name); g.top = name; };
    g.top = 'market';
    idle.when('recap', open('recap'));
    idle.when('fair', open('fairCeremony'), { over: 'fair' });
    idle.when('fair', open('fairCeremony'), { over: 'fair' });
    pass(5000);
    assert.deepEqual(came, []);
    g.top = null;
    pass(5000);
    assert.deepEqual(came, ['fairCeremony'], 'once, and the card behind it');
    g.top = null;
    pass(1000);
    assert.deepEqual(came, ['fairCeremony', 'recap']);
    g.top = 'fair';
    idle.when('fair', open('fairCeremony'), { over: 'fair' });
    assert.equal(came.length, 3, 'who looks at the Fair waits for its results');
  } finally { mock.timers.reset(); }
});

test('D3-4: a card nobody answered keeps its news, the hours are those of this absence', async () => {
  const document = installDom();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const { createRecap } = await import('../public/js/ui/recap.js');
    const h = coopHarness({ seed: 3 });
    const now = h.clock.now();
    const me = h.state.players.p1;
    me.joinedAt = now - 9e9;
    me.lastSeenAt = now - 3 * 3_600_000;
    me.seenLevel = 1;
    field(h, 6, () => wheat(now));
    localStorage.setItem('hh.recap', JSON.stringify({ [`p1:${me.joinedAt}`]: { owed: now - 79 * 86_400_000, here: now - 3 * 3_600_000 } }));
    let spec = null;
    const opened = [];
    const ui = { panels: { register: (n, x) => { spec = x; }, top: () => null, has: () => false, on() {}, open: (n) => opened.push(n) }, whenIdle: (k, fn) => fn() };
    createRecap({ store: h.a.store, ui, controller: { do() {} }, view: {} }).onWelcome();
    for (let k = 0; k < 40 && !opened.length; k++) { mock.timers.tick(100); await new Promise((f) => { setImmediate(f); }); }
    assert.deepEqual(opened, ['recap']);
    const body = document.createElement('div');
    spec.mount(body, { close() {} });
    assert.match(textOf(body), /away for 3h/);
  } finally { mock.timers.reset(); }
});

/** A sheet of ui/panels on a store, as the shell mounts it: { body, update(), acts }. */
function sheet(document, panel, h, args = {}) {
  const st = h.a.store;
  const acts = [];
  const ctx = { store: st, args, now: () => h.clock.now(), ui: { toast() {}, panels: { has: () => false, on: () => () => {}, open() {} } }, open() {}, close: () => acts.push(['close']),
    act: (type, a) => { acts.push([type, a]); return st.act(type, a); }, every() {}, on: () => () => {} };
  const body = document.createElement('div');
  document.body.append(body);
  const m = panel.mount(body, ctx);
  return { body, acts, update: () => m?.update?.() };
}

test('R3-2: "Keep N of each" pulled to its end stays, says why the list is empty, and brings the list back', async () => {
  const document = installDom();
  const { tidyPanel } = await import('../public/js/ui/panels/tidy.js');
  const h = coopHarness({ seed: 5 });
  Object.assign(h.state.farm.inventory, { wheat: 60, corn: 45 });
  field(h, 4, () => null);
  const { body } = sheet(document, tidyPanel, h);
  const range = () => body.querySelector('.pn-tidykeep .pn-range');
  assert.equal(body.querySelectorAll('.pn-tidyrow').length, 2);
  const pull = (v) => { const el = range(); el.value = String(v); el.dispatch('input', { target: el }); el.dispatch('change', { target: el }); };
  pull(100);
  assert.equal(body.querySelectorAll('.pn-tidyrow').length, 0);
  assert.ok(range(), 'the slider is still there');
  assert.match(textOf(body), /No good has more than that/);
  pull(20);
  assert.equal(body.querySelectorAll('.pn-tidyrow').length, 2);
});

test('D3-3, D3-5: Enter in a name field is the field\'s alone; the sheet hears of a new name', async () => {
  // every field that leaves on Enter: the key's click went to the button that got the focus (the sheet's ✕)
  for (const f of ['ui/panels/animals.js', 'ui/panels/nursery.js', 'ui/naming.js', 'ui/index.js']) {
    const src = read(`public/js/${f}`);
    for (const m of src.matchAll(/e\.key === 'Enter'\)([^;]*;)/g)) assert.match(m[1], /^ \{ e\.preventDefault\(\);/, `${f}: ${m[0]}`);
  }
  const { animalsPanel } = await import('../public/js/ui/panels/animals.js');
  assert.ok(animalsPanel.topics.includes('names'));
});

test('T3-6, R3-3: an unticked box shows no tick; the button\'s small line may take two rows', () => {
  const css = read('public/css/feel.css');
  assert.match(css, /\.bring-pick:not\(\[aria-checked="true"\]\) \.bring-box svg \{ visibility: hidden; \}/);
  assert.match(css, /\.recap \.recap-bring span span \{[^}]*white-space: normal/);
});

test('R3-6, D3-6, T3-13: one good, one crate; the land is called what the Market calls it', async () => {
  const { t, setLang, N } = await import('../public/js/i18n/index.js');
  assert.equal(t('v2-playui.tidy.done', { n: 1, coins: 14 }), '1 good sold for 14 coins');
  assert.equal(t('farm.map.needCrates', { n: 1, q: 'x' }), '1 Wooden Crate');
  assert.equal(t('farm.map.needPlanks', { n: 10, q: 'x' }), '10 Planks');
  const { parcelOfPiece, FISHING } = await import('../shared/content/index.js');
  const land = parcelOfPiece(FISHING.spots.expansion);
  assert.match(t('home.fish.noSpot', { n: 28, land: N(land.id, 'parcels'), l: land.unlock }), /Willow Meadow \(from level 21\)/);
  await setLang('bg');
  try {
    assert.equal(t('v2-playui.tidy.done', { n: 1, coins: 14 }), 'Продадена е 1 стока за 14 монети');
    assert.doesNotMatch(t('home.fish.noSpot', { n: 28, land: 'Върбовата ливада', l: 21 }), /разширение/);
  } finally { await setLang('en'); }
});

test('D3-7: no medal draws a seedling, not a blank face', async () => {
  installDom();
  const { medalArt } = await import('../public/js/ui/panels/fair.js');
  const parts = (metal) => medalArt(metal, '', 112).children.length;
  assert.equal(parts('none'), 6);
});

/** The notices of a phone, a clock that only moves with pass(). */
async function phoneToasts(fn) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const realMedia = globalThis.matchMedia;
  const realNow = performance.now;
  let clock = 1e6;
  performance.now = () => clock;
  try {
    const document = installDom();
    globalThis.matchMedia = (q) => ({ matches: /max-width: 600px/.test(q), addEventListener() {}, removeEventListener() {} });
    const { h } = await import('../public/js/ui/dom.js');
    const { createToasts } = await import('../public/js/ui/toasts.js');
    const hud = h('div#hud', h('div#toasts'), h('div#banners'));
    document.body.append(hud);
    const T = createToasts({ store: { state: null, pid: 'p1' }, ui: { panels: { top: () => null, on: () => () => {} } } }, (c) => c);
    const pass = (ms) => { for (let i = 0; i < ms; i += 50) { clock += 50; mock.timers.tick(50); } };
    const up = () => ['.unlock-banner', '.notice', '.toast.own'].flatMap((s) => [...document.body.querySelectorAll(s)]).filter((x) => !x.classList.contains('leaving')).map((x) => textOf(x));
    await fn({ T, pass, up, hud, document });
  } finally { mock.timers.reset(); performance.now = realNow; globalThis.matchMedia = realMedia; }
}

test('T3-2: after a show a phone says one thing at a time, and says all of it', async () => phoneToasts(async ({ T, pass, up, hud, document }) => {
  T.holdCards(true);
  T.banner({ id: 'album', kind: 'album', ribbon: 'Album find!', message: 'A long card with a picture' });
  T.banner({ id: 'land', ribbon: 'Bigger land!', message: 'words' });
  T.notice('You have 7 perk points to spend.');
  T.toast('A Winter Lights prize is ready', { own: 'yard.step', kind: 'ok', ms: 8000, action: { label: 'Unwrap', fn() {} } });
  pass(3000);
  assert.deepEqual(up(), [], 'the show has the stage');
  T.holdCards(false);
  assert.deepEqual(up(), [], 'the star it held comes first');
  assert.ok(hud.classList.contains('in-turn'), 'the feed keeps out of the way');
  const seen = new Set();
  let most = 0;
  for (let i = 0; i < 200; i++) {
    pass(200);
    const now = up();
    most = Math.max(most, now.length);
    for (const x of now) seen.add(x.match(/perk|Winter|Album|Bigger/)?.[0]);
  }
  assert.equal(most, 1);
  assert.deepEqual([...seen].sort(), ['Album', 'Bigger', 'Winter', 'perk']);
  assert.ok(!hud.classList.contains('in-turn'));
  assert.equal(T.quiet(), true);
  assert.equal(document.body.querySelector('.banner-more').hidden, true);
}));

test('T3-2: what the partner asks goes before the news that waits', async () => phoneToasts(async ({ T, pass, up }) => {
  T.holdCards(true);
  for (const n of ['one', 'two', 'three']) T.banner({ id: n, ribbon: `News ${n}`, message: 'x' });
  T.holdCards(false);
  pass(400);
  assert.match(up()[0], /News one/);
  T.notice('Mia asks for a Friendly Duel', { action: { label: 'See', fn() {} } });
  T.banner({ id: 'wish-ask-1', kind: 'wish', ask: true, ribbon: 'A wish', message: 'y' });
  const seen = [];
  for (let i = 0; i < 220; i++) { pass(200); const x = up()[0]?.match(/News (one|two|three)|Duel|wish/)?.[0]; if (x && x !== seen.at(-1)) seen.push(x); }
  assert.deepEqual(seen, ['News one', 'Duel', 'wish', 'News two', 'News three']);
}));

test('T3-2: a star on the screen is a voice too; a card that others wait for is a chip', async () => phoneToasts(async ({ T, pass, up, document }) => {
  document.body.classList.add('celebrating');
  T.banner({ id: 'a', kind: 'album', ribbon: 'Album find!', message: 'x' });
  T.banner({ id: 'b', kind: 'album', ribbon: 'Another find!', message: 'y' });
  pass(2000);
  assert.deepEqual(up(), []);
  document.body.classList.remove('celebrating');
  pass(400);
  assert.equal(up().length, 1);
  assert.ok(document.body.querySelector('.unlock-banner').classList.contains('compact'));
  pass(8000);
  assert.equal(up().length, 1);
  assert.ok(![...document.body.querySelectorAll('.unlock-banner')].find((x) => !x.classList.contains('leaving')).classList.contains('compact'), 'the last one has the time to say it all');
}));

test('D3-9: the hearts a phone only guessed go with the server\'s no', async () => phoneToasts(async ({ T, pass, document }) => {
  const el = T.toast('+3 ♥', { kind: 'love', ms: 2200 });
  assert.equal(document.body.querySelectorAll('.toast').length, 1);
  T.drop(el);
  pass(300);
  assert.equal(document.body.querySelectorAll('.toast').length, 0);
  const src = read('public/js/ui/index.js');
  assert.match(src, /store\.on\('reject', \(r\) => \{ if \(!r\.local && myHearts\) \{ toasts\.drop\(myHearts\); myHearts = null; \} \}\);/);
  assert.match(src, /if \(local\) myHearts = el;/);
}));

test('T3-4: closeBanner takes back a line, up or waiting', async () => phoneToasts(async ({ T, pass, up }) => {
  const line = (own) => T.toast(`line ${own}`, { own, ms: 8000, action: { label: 'Look', fn() {} } });
  line('one');
  line('two');
  assert.equal(up().length, 1);
  T.closeBanner('two');
  T.closeBanner('one');
  pass(3000);
  assert.deepEqual(up(), []);
  const yard = read('public/js/ui/panels/yard.js');
  assert.match(yard, /name === 'event'\) \{ ui\.hush\?\.\('yard\.hello'\); ui\.hush\?\.\('yard\.step'\); \}/);
}));

test('T3-3, T3-11: the unwrapping and the flight have the stage from the first press, and give it back on every way out', () => {
  const panels = read('public/js/ui/panels/yard-panels.js');
  assert.match(panels, /const close = \(\) => \{ el\.remove\(\);[^\n]*holdMoments\?\.\(false, 'present'\); \};/);
  assert.match(panels, /destroy: \(\) => shown\?\.close\(\)/);
  const recap = read('public/js/ui/recap.js');
  assert.match(recap, /ui\.holdMoments\?\.\(true\);\n\s*done\(\);\n\s*bring\.start\(\)\.catch\(\(\) => null\)\.then\(\(r\) => \{ if \(r === null\) ui\.holdMoments\?\.\(false\); \}\)/);
});

test('T3-5: a ghost never starts behind the Barn, and a phone says what goes down and how many are left', async () => {
  const { hiddenBehind } = await import('../public/js/game/controller.js');
  const barn = [{ x: 10, z: 10, w: 4, d: 4, shade: 2 }];
  // the eye stands at +x +z (yaw 45 degrees): what is at a smaller x and z is behind the house
  assert.equal(hiddenBehind({ x: 8, z: 8, w: 2, d: 1 }, barn), true, 'wholly behind it');
  assert.equal(hiddenBehind({ x: 14, z: 14, w: 2, d: 1 }, barn), false, 'in front of it');
  assert.equal(hiddenBehind({ x: 16, z: 6, w: 2, d: 1 }, barn), false, 'beside it');
  assert.equal(hiddenBehind({ x: 1, z: 1, w: 2, d: 1 }, barn), false, 'far behind, over the roof');
  assert.equal(hiddenBehind({ x: 14, z: 14, w: 2, d: 1 }, barn, Math.PI / 4 + Math.PI), true, 'the view turned round');
  assert.equal(hiddenBehind({ x: 8, z: 8, w: 1, d: 1 }, [{ x: 10, z: 10, w: 1, d: 1, shade: 0 }]), false, 'a flower bed hides nothing');
  const src = read('public/js/game/controller.js');
  assert.equal((src.match(/freeSpotNear\([^\n]*spotRank\(/g) ?? []).length, 3, 'the first ghost, the next one and the phone\'s own');
  assert.match(src, /if \(k > r1 && best && best\.score < 2\) break;/, 'nothing in sight close by: it looks further');
  const bar = read('public/js/game/touch-build.js');
  assert.match(bar, /b\.left > 0 \? tn\('dock\.build\.what', b\.left/);
});

test('T3-8: a bought machine says so on its card, and "Show me" goes to where it stands', () => {
  const shed = read('public/js/ui/panels/shed.js');
  // from the farm's event: a purchase that was asked about first ("A big purchase") comes through the dialog, not the button
  assert.match(shed, /ctx\.on\(ctx\.store, 'fx',[\s\S]{0,120}ev\?\.e !== 'machineBought'\) return;\s*fresh = \{ id: ev\.id, tier: ev\.tier,/);
  assert.match(shed, /since < 1500 \? '\.fresh' : ''/, 'a redraw does not play it again');
  assert.match(shed, /panels\.closeAll\(\); ctx\.view\?\.yard\?\.show\?\.\(id, \{ pop: true \}\)/);
  assert.match(read('public/js/render/index.js'), /if \(pop && R\.motion === 'full'\) R\.yard\.pop\(id\)/);
  assert.match(read('public/css/panels.css'), /body\.motion-reduced \.pn-mach\.fresh[^{]*\{ animation: none; \}/);
  for (const l of ['en', 'bg']) assert.match(read(`public/js/i18n/${l}/v2-playui.js`), /'v2-playui\.shed\.new':/);
});

test('T3-12: my own delivery keeps its place a moment, with the thanks and the coins', async () => {
  installDom().body.replaceChildren();
  const src = read('public/js/ui/panels/orders.js');
  assert.match(src, /const mine = Boolean\(local\) && ev\?\.e === 'orderFilled'/);
  assert.match(src, /kind: mine \? 'mine'/);
  assert.match(src, /if \(mine\) resort = true; epoch\+\+; update\(\); \}, GHOST_MS\)/);
  for (const l of ['en', 'bg']) assert.match(read(`public/js/i18n/${l}/market.js`), /'market\.orders\.ghostMine': '✓ \{name\}/);
});

test('T3-9: the big question names the machine, the land and the tool', async () => {
  const { softCopy } = await import('../public/js/ui/dialogs.js');
  const ask = (type, args) => softCopy('BIG_SPEND', { state: null, pid: 'p1', args, cost: { coins: 25000 }, type });
  assert.equal(ask('buyMachine', { id: 'tractor' }).lead, 'Buy Tractor?');
  assert.equal(ask('buyMachine', { id: 'tractor' }).icon, 'machine_tractor');
  assert.match(ask('buyTool', { tool: 'wide_sickle' }).lead, /Wide Sickle/);
  assert.match(ask('expand', { expansion: 'old_orchard' }).lead, /^Buy (?!old_orchard)/);
  assert.equal(ask('upgradeBarn', {}).lead, 'Spend this much?');
});

test('D3-8, T3-10, R3-5: the high five says how, the pill never lies on a title, a line keeps off the placing buttons', () => {
  const ui = read('public/js/ui/index.js');
  assert.match(ui, /<= COOP\.highFive\.radius/);
  assert.match(ui, /near \? touchText\(t\('shell\.highFiveWait'[^\n]*: t\('shell\.highFiveFar'/);
  for (const l of ['en', 'bg']) assert.match(read(`public/js/i18n/${l}/shell.js`), /'shell\.highFiveFar': '\{name\}/);
  const toasts = read('public/js/ui/toasts.js');
  assert.match(toasts, /if \(over\(\)\) \{ el\.remove\(\); return; \}/);
  assert.equal((toasts.match(/getElementById\('touch-build'\)/g) ?? []).length, 2, 'above it at the bottom, clear of it at the top');
});

test('R3-4: a sale line goes over a line with a button, never on it; a Barn sold to nothing is tidy', () => {
  assert.match(read('public/js/ui/toasts.js'), /if \(lies\) top = Math\.max\(4, act\.top - 8 - hgt\);/);
  assert.match(read('public/js/ui/panels/tidy.js'), /rest = 0;[^\n]*\n\s+if \(!pick\.keep\) pick\.moved = false;/);
});
