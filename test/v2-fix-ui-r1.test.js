// Version 2, QA round 1, the ui area: what the fixes promise (docs/agent-notes/v2-fix-ui.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { T0, makeFarm } from './helpers.js';
import { installDom } from './ui-qa2-dom.js';
import { storyFarm } from './helpers/ui-panels.js';
import { controllerRig } from './helpers/ui-shell.js';
import { canPlace } from '../shared/rules/grid.js';
import { CONTENT, MACHINES, xpForLevel } from '../shared/content/index.js';
import { runAction, makeCtx, ACTIONS } from '../shared/rules/index.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const wait = (ms) => new Promise((f) => { setTimeout(f, ms); });

test('T-1, O-1, O-3, O-7: the second tap of a double tap never presses what the first one put under the finger', async () => {
  const { createTwin, STEPS } = await import('../public/js/ui/panels/twin.js');
  const tw = createTwin({ ms: 700, px: 32 });
  const at = (text, ts, more = {}) => ({ x: 100, y: 500, text, ts, now: ts, ...more });
  const buy = { key: 'shed:tractor', step: true };
  assert.equal(tw.blocks(at('Buy 25,000', 1000, buy)), false);
  tw.done(1040);
  assert.equal(tw.blocks(at('Buy 120,000', 1165, buy)), true, 'the next tier, 125 ms later');
  assert.equal(tw.blocks(at('Buy 120,000', 1700, buy)), true, 'and a third tap in the same breath');
  assert.equal(tw.blocks(at('Buy 120,000', 1741, buy)), false, 'a tap of its own is heard');
  tw.done(1750);
  // the same words on a further step ("Pay 10%") are still another payment; the same words on a plain button are not
  assert.equal(tw.blocks(at('Buy 120,000', 1900, buy)), true);
  tw.done(5000);
  for (let i = 0; i < 5; i++) assert.equal(tw.blocks({ ...at('Make', 6000 + i * 130), key: 'bld:make:bread' }), false, 'Make, five times quickly');
  tw.done(6600);
  assert.equal(tw.blocks({ ...at('Look', 6700), x: 180 }), false, 'another button beside it');
  // a slow phone: the sheet was drawn long after the press; what counts is when the finger came down
  assert.equal(tw.blocks(at('Sell 365', 9000)), false);
  tw.done(10_400);
  assert.equal(tw.blocks({ ...at('Sell 120', 9130), now: 10_410 }), true, 'a tap made before the new list was drawn');
  // the button says what it does in a word of its own: `data-act` is how a field names its button (ui/index.js keepInView)
  assert.match(read('public/js/ui/panels/kit.js'), /\(act \? \{ does: act \} : \{\}\)/);
  assert.match(read('public/js/ui/panels/twin.js'), /STEPS\.has\(el\.dataset\?\.does\)/);
  for (const x of ['buyMachine', 'upgradeBarn', 'upgradeSlot', 'upgradeHome', 'upgradeObject', 'townFund']) assert.ok(STEPS.has(x), x);
  for (const x of STEPS) assert.ok(Object.hasOwn(ACTIONS, x), `${x} is an action of the rules`);
});

test('O-7: only what stands in a sheet or a question is held back; the farm\'s own chips answer every tap', async () => {
  const document = installDom();
  const { attachTwin } = await import('../public/js/ui/panels/twin.js');
  let hear = null;
  let ms = 1000;
  const root = { addEventListener: (_, fn) => { hear = fn; }, removeEventListener: () => { hear = null; } };
  const off = attachTwin(root, { now: () => ms, later: (fn) => fn() });
  const click = (el) => { let stopped = false; hear({ target: el, isTrusted: true, clientX: 10, clientY: 10, detail: 1, timeStamp: ms, preventDefault() {}, stopPropagation() { stopped = true; } }); return stopped; };
  const btn = (text, inSheet) => { const b = document.createElement('button'); b.textContent = text; const s = document.createElement('section'); if (inSheet) s.className = 'hh-panel'; s.append(b); document.body.append(s); return b; };
  assert.equal(click(btn('Market', false)), false);
  ms += 120;
  assert.equal(click(btn('Buy', true)), true, 'the sheet that the first tap opened');
  ms += 5000;
  assert.equal(click(btn('Cast', false)), false);
  ms += 120;
  assert.equal(click(btn('Hook it!', false)), false, 'a fish bites at once');
  off();
  assert.equal(hear, null);
});

test('T-1: the shed\'s Buy sends the price it showed where the rules compare it, and Tidy up\'s next list starts without "from now on"', async () => {
  const { I } = await import('../public/js/ui/panels/intents.js');
  const { ACTIONS } = await import('../shared/rules/index.js');
  const b = I.buyMachine('tractor', 25_000);
  assert.deepEqual(b, { type: 'buyMachine', args: { id: 'tractor', ...(ACTIONS.buyMachine.schema?.max ? { max: 25_000 } : {}) } });
  const shed = read('public/js/ui/panels/shed.js');
  assert.match(shed, /guard: \(\) => nextTier\(st\(\), id\)\?\.tier !== next\.tier/, 'the tier on the button and no other');
  assert.match(read('public/js/ui/panels/tidy.js'), /pick\.stay = false;/);
});

test('T-3: a plot just painted takes no second, dearer layer from the same double tap; a moment later it does', async () => {
  const { createSoilBrush, WET_MS } = await import('../public/js/game/soil-brush.js');
  const s = makeFarm();
  s.farm.xp = xpForLevel(20);
  s.farm.wallet.coins = 1_000_000;
  const [id, o] = Object.entries(s.farm.objects).find(([, x]) => x.def === 'plot');
  let clock = 0;
  const sent = [];
  const brush = createSoilBrush({ store: { state: s, ready: true, on: () => {} }, view: { highlight: () => {} }, now: () => clock,
    perform: (type, args) => { sent.push(args); return runAction(s, { type, args: { ...args, confirm: ['BIG_SPEND'] } }, makeCtx(s, { now: T0, pid: 'p1', cid: 'zz', seq: sent.length, grace: 0 })); } });
  brush.start();
  const spot = { kind: 'object', id, x: o.x, z: o.z, px: o.x + 0.5, pz: o.z + 0.5 };
  const tap = () => { brush.begin(spot); return brush.lift(); };
  assert.ok(tap()?.ok);
  clock = 130;
  tap();
  assert.equal(sent.length, 1, 'nothing is sent, nothing is said to be refused');
  assert.equal(s.farm.objects[id].soil, 1);
  clock = WET_MS + 1;
  assert.ok(tap()?.ok);
  assert.equal(s.farm.objects[id].soil, 2);
});

test('CL-1: what is missing is asked for again when the line is back, and the notice goes then', async () => {
  const lazy = await import('../public/js/net/lazy.js');
  const back = [];
  const had = { d: globalThis.dispatchEvent, t: globalThis.setTimeout };
  globalThis.dispatchEvent = (e) => { back.push(e.type); return true; };
  try {
    let down = true;
    const load = () => (down ? Promise.reject(new TypeError('Failed to fetch dynamically imported module: /js/ui/panels/index.js')) : Promise.resolve({ ok: 1 }));
    await assert.rejects(lazy.lazyImport('panels', load, true));
    assert.equal(lazy.filesLost(), true);
    lazy.retryLost();
    await wait(5);
    assert.equal(lazy.filesLost(), true, 'still down');
    assert.ok(!back.includes('hh:assets-back'));
    down = false;
    lazy.retryLost();
    await wait(5);
    assert.equal(lazy.filesLost(), false);
    assert.equal(back.filter((x) => x === 'hh:assets-back').length, 1);
    // a file asked for once in the background (the sideways rows, the bare field's button) does its work on its late arrival,
    // once, though the socket, the link and the notice's own clock may all ask in the same moment
    down = true;
    const used = [];
    await assert.rejects(lazy.lazyImport('hscroll', load, (m) => used.push(m.ok)));
    down = false;
    lazy.retryLost();
    lazy.retryLost();
    await wait(5);
    assert.deepEqual(used, [1]);
    assert.equal(lazy.filesLost(), false);
    assert.equal(back.filter((x) => x === 'hh:assets-back').length, 2);
  } finally { globalThis.dispatchEvent = had.d; }
  // when the line is back, said by the socket or by the link; and by nobody, when the socket sat the dead spot out
  const main = read('public/js/main.js');
  assert.match(main, /if \(s === 'open'\) retryLost\(\);/);
  assert.match(main, /if \(!down\) retryLost\(\);/);
  assert.match(main, /if \(filesLost\(\) && assetsNotice\?\.isConnected\) retryLost\(\); else clearInterval\(again\);/);
  // what the first seconds of the game fetch in the background says what to do with a late arrival
  for (const [file, name] of [['hud', 'hscroll'], ['index', 'bare-field'], ['recap', 'town']]) {
    assert.match(read(`public/js/ui/${file}.js`), new RegExp(`lazyImport\\('${name}', \\(\\) => import\\('[^']+'\\), (weekly|\\(m\\) => m\\.)`), name);
  }
  assert.match(read('public/js/main.js'), /addEventListener\('hh:assets-back', \(\) => assetsNotice\?\.remove\(\)\)/);
});

test('N-7: a good has one price: the Barn and a recipe show what the Market pays for it now', async () => {
  const { barnView, unitPriceOf } = await import('../public/js/ui/panels/model.js');
  const { state } = storyFarm({ now: T0 });
  state.farm.inventory.wheat = 40;
  const rows = barnView(state, T0).stacks;
  assert.ok(rows.length > 2);
  for (const r of rows) { assert.equal(r.sell, unitPriceOf(state, r.id, T0), r.id); assert.equal(r.value, r.sell * r.n); }
  assert.match(read('public/js/ui/panels/model.js'), /sell: unitPriceOf\(state, r\.id, now\), xp: r\.xp/, 'a recipe');
  assert.match(read('public/js/ui/panels/barn.js'), /barnView\(st, ctx\.now\(\)\)/);
});

test('N-8: the head of a workshop goes on counting', async () => {
  assert.match(read('public/js/ui/panels/building.js'), /kit\.timer\(h\('span'\), \{ end: h2\.end, say: \(\) => of\(headLines\(v, ctx\.now\(\)\)\) \?\? '' \}\)/);
  assert.match(read('public/js/ui/panels/kit.js'), /if \(t\.say\) \{ const s = t\.say\(\); if \(t\.el\.textContent !== s\) t\.el\.textContent = s; \}/);
});

test('N-4: a level\'s news name the machines and golden soil; a further tier only to who has the one before', async () => {
  const { unlockRows, nextUnlocks, unlockName, unlockIcon } = await import('../public/js/ui/hud.js');
  const { newsAt, unlocksFor } = await import('../public/js/ui/levelup.js');
  const { hasIcon } = await import('../public/js/render/icons.js');
  let seen = 0;
  for (const m of MACHINES) {
    m.tiers.forEach((x, i) => {
      const has = (own) => unlockRows(x.lvl, own).some((u) => u.family === 'machines' && u.id === m.id && u.tier === i + 1);
      assert.equal(has(i ? { [m.id]: { tier: i } } : null), true, `${m.id} ${i + 1} at ${x.lvl}`);
      if (i) assert.equal(has({}), false, `${m.id} ${i + 1}: not without tier ${i}`);
      seen += 1;
    });
    assert.ok(unlockName({ family: 'machines', id: m.id, tier: 1 }).length > 3);
  }
  assert.ok(seen >= 8);
  assert.ok([...Array(30).keys()].some((l) => unlockRows(l + 1).some((u) => u.family === 'soil')), 'golden soil has its level');
  const first = Math.min(...MACHINES.map((m) => m.tiers[0].lvl));
  assert.equal(newsAt(first)[0].family, 'machines', 'the machine comes first on its level\'s card');
  assert.ok(unlocksFor(first).things.every((u) => u.name && !/undefined|NaN/.test(u.name)));
  for (const u of nextUnlocks(first - 1, 4)) assert.ok(typeof unlockIcon(u) === 'string');
  assert.equal(typeof hasIcon, 'function');
});

test('O-6: an order\'s card and the goal line say what Deliver pays, the farm\'s beauty included', async () => {
  const { orderLine } = await import('../public/js/ui/tracker.js');
  const order = { items: [{ item: 'wheat', qty: 3 }], coins: 1000 };
  assert.match(orderLine(order, 0), /1,000/);
  assert.match(orderLine(order, 600), /1,060/);
  assert.match(read('public/js/ui/panels/orders.js'), /withBeauty\(o\.coins, beautyOrderBp\(st, ctx\.now\(\)\)\)/);
  assert.match(read('shared/rules/actions/orders.js'), /beautyOrderBp/, 'the same percent the rules add');
});

test('O-8: the tally counts every coin that came, a star\'s pay too', async () => {
  const { sumOf } = await import('../public/js/game/bring-in.js');
  assert.equal(sumOf([{ e: 'crateOpened', coins: 500 }], 'crates', 1, 10, 5620).coins, 5620);
  assert.equal(sumOf([], 'plots', 1, 10).coins, 0);
});

test('O-9, N-5: the cards wait for whoever has the stage, and for all of them', () => {
  const src = read('public/js/ui/index.js');
  assert.match(src, /if \(on\) stageOf\.add\(who\); else stageOf\.delete\(who\);\n\s+const held = stageOf\.size > 0;/);
  assert.match(read('public/js/ui/bring-in.js'), /holdMoments\?\.\(true, 'replant'\)/);
  assert.match(read('public/js/ui/panels/shed.js'), /ui\.holdMoments\(true, 'machine'\)/);
});

test('O-13: a row of Tidy up says who the rest waits for, in both languages', async () => {
  const { tidyPlan } = await import('../public/js/ui/panels/tidy-plan.js');
  const { ruleWaits } = await import('../public/js/ui/machine-words.js');
  const { state } = storyFarm({ now: T0 });
  for (const r of tidyPlan(state, T0, 'p1', { keep: 0, per: {}, off: new Set() }).rows) {
    assert.ok(Number.isSafeInteger(r.kept) && r.claims !== undefined, r.item);
    const w = ruleWaits(r);
    assert.ok(w === null || w === undefined || (typeof w === 'string' && !/undefined|NaN|\{/.test(w)), String(w));
  }
  for (const l of ['en', 'bg']) assert.ok(Object.keys((await import(`../public/js/i18n/${l}/v2-playui.js`)).default).includes('v2-playui.tidy.none'), l);
});

test('L1-09, L1-10: a festival\'s start has no farmer in front of it; a farm ribbon says its grade', async () => {
  const { feedText } = await import('../public/js/ui/feed.js');
  const s = makeFarm();
  const fest = [...CONTENT.festivals.keys()][0];
  assert.equal(feedText({ k: 'event', id: fest, what: 'open', by: 'sys', at: T0 }, s, 'p1').actor, null);
  assert.match(read('public/js/ui/panels/journal.js'), /\['event', 'land'\]\.includes\(row\?\.k\) && feedRow\(row, st\)\.actor === null/);
  const rb = [...CONTENT.ribbons.values()][0];
  const two = [1, 2].map((n) => feedText({ k: 'ribbon', id: rb.id, t: n, by: 'sys', at: T0 }, s, 'p1').text);
  assert.notEqual(two[0], two[1]);
});

test('N-6: a long name in the bar keeps its letters\' size: closer, then on two lines, else narrower', async () => {
  installDom();
  const { fitLabel, unfitLabel } = await import('../public/js/ui/dom.js');
  const label = (text, room, wide) => { const cls = new Set(); return { isConnected: true, textContent: text, dataset: {}, style: {}, clientWidth: room, cls, getClientRects: () => [1],
    classList: { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (x) => cls.has(x) },
    get scrollWidth() { return Math.round(wide * (this.style.letterSpacing ? 0.93 : 1)); } }; };
  const a = label('Домат', 60, 44); fitLabel(a);
  assert.ok(!a.style.letterSpacing && !a.cls.size);
  const b = label('Царевица', 60, 63); fitLabel(b);
  assert.ok(b.style.letterSpacing && !b.cls.size);
  const c = label('Захарна тръстика', 60, 118); fitLabel(c);
  assert.ok(c.cls.has('two') && !c.style.transform);
  const d = label('Слънчоглед', 60, 80); fitLabel(d);
  assert.match(d.style.transform, /scaleX\(0\.8/);
  for (const x of [a, b, c, d]) assert.ok(!x.style.fontSize, 'never a smaller size');
  unfitLabel(d);
  assert.ok(!d.cls.size && !d.style.transform);
});

test('L1-11: every find of the album has a picture of its own', async () => {
  installDom();
  const { stickerArt } = await import('../public/js/ui/panels/collections.js');
  const flat = (el) => JSON.stringify([...(el.childNodes ?? [])].map((c) => [c.tagName, c.getAttribute?.('d'), c.getAttribute?.('fill'), c.getAttribute?.('cx'), flat(c)]));
  const seen = new Map();
  for (const c of CONTENT.collections.values()) for (const it of c.items) {
    const k = flat(stickerArt(c.id, it.id));
    assert.ok(!seen.has(k), `${it.id} looks like ${seen.get(k)}`);
    seen.set(k, it.id);
  }
  assert.ok(seen.size >= 60);
});

test('L1-16: on a short phone a panel\'s tip rolls away with the words', async () => {
  const document = installDom();
  const { mountPanelTip } = await import('../public/js/ui/tutorial.js');
  const real = globalThis.matchMedia;
  const frame = document.createElement('section');
  const scroll = document.createElement('div');
  scroll.className = 'hh-panel-scroll';
  scroll.append(document.createElement('p'));
  frame.append(scroll);
  document.body.append(frame);
  let seen = 0;
  try {
    globalThis.matchMedia = (q) => ({ matches: /max-height: 700px/.test(q), addEventListener() {} });
    const el = mountPanelTip(frame, { label: 'Tip:', words: 'x', closeLabel: 'Close', onSeen: () => { seen += 1; }, setTimer: (fn) => fn() });
    assert.equal(scroll.childNodes[0], el);
    assert.equal(seen, 1, 'and it still counts as seen after its two seconds');
  } finally { globalThis.matchMedia = real; }
});

test('L1-12, L1-13, L1-15: what is read is dark enough, what is pressed is 44 px, snow falls behind the words', () => {
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const style = read('public/css/style.css');
  const val = (v) => style.match(new RegExp(`--${v}:\\s*(#[0-9A-Fa-f]{6})`))[1];
  assert.ok(ratio(val('xp-shade'), val('v2-sink-2')) >= 3, 'the level bar on its track');
  assert.match(style, /\.xp > \.fill \{[^}]*background: var\(--xp-shade\)/);
  const panels = read('public/css/panels.css');
  assert.ok(ratio(val('go-900'), val('v2-sink')) >= 4.5);
  assert.match(panels, /\.pn-recipe-facts em \{ color: var\(--go-900\)/);
  assert.doesNotMatch(panels, /\.pn-later-item \{[^}]*opacity/);
  assert.match(panels, /\.pn-seg-btn \{ min-height: 44px;/);
  assert.match(read('public/css/panels-yard.css'), /\.yd-snowfall \{ position: absolute; inset: 0; z-index: -2;/);
});

test('N-17: the last piece of a gift the shop does not sell ends the building, with no word about a lock', async () => {
  const r = await controllerRig();
  for (const st of [r.store.state, r.h.state]) { st.farm.xp = xpForLevel(15); st.farm.storage = { ...st.farm.storage, silver_rosette: 1 }; }
  assert.equal(r.c.place('silver_rosette'), true);
  let spot = null;
  for (let z = 14; z < 50 && !spot; z++) for (let x = 14; x < 50 && !spot; x++) if (canPlace(r.store.state, 'silver_rosette', x, z, 0) === null) spot = { x, z };
  r.ptr.move(spot.x, spot.z);
  r.ptr.click(spot.x, spot.z);
  assert.equal(Object.values(r.store.state.farm.objects).filter((o) => o.def === 'silver_rosette').length, 1);
  assert.equal(r.c.tool.build, null, 'no ghost of a second one');
});

test('round 1, the closing look: a notice leaves Tidy up\'s button free, and sideways nothing lies on anything', () => {
  // toasts.js lifts an action line over every foot that says it sticks
  assert.match(read('public/js/ui/panels/tidy.js'), /h\('div\.pn-tidyfoot', \{ 'data-sticky-foot': '1' \}\)/);
  assert.match(read('public/js/ui/toasts.js'), /\[data-sticky-foot\]/);
  // the tool pop-up's paper is as wide as its three columns, whatever else stands in the tray
  assert.match(read('public/css/mobile.css'), /grid-template-columns: repeat\(3, 64px\);\s*gap: 8px 6px; padding: 10px; max-width: none;/);
  // a small news chip and a star's stand under the goal chip on every phone held sideways (round 2: it had been the narrow ones
  // only, and at 844 px the chip's arrow was covered), and so do the lines
  assert.match(read('public/css/feel.css'), /@media \(max-height: 500px\) \{\s*\.banners > :is\(\.unlock-banner\.compact:not\(\.open\), \.rosette\):first-child \{ margin-top: 48px; \}/);
  const side = read('public/css/mobile.css').split('@media (max-height: 500px) and (min-width: 601px) {')[1];
  assert.match(side, /\.tracker-chip-wrap \{ top: calc\(56px \+ var\(--sat\)\)/);
  assert.match(side, /\.toasts, \.notice \{ top: calc\(104px \+ var\(--sat\)\); \}/);
  // and a notice keeps between the tool column and Harvey
  assert.match(side, /\.notice, #hud\.has-banner:not\(#_\) \.notice \{ left: calc\(var\(--side-l\) \+ 4px \+ var\(--sal\)\); right: calc\(var\(--side-r\) \+ 4px \+ var\(--sar\)\);/);
});
