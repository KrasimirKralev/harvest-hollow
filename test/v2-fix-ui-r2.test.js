// Version 2, QA round 2, the ui area: what the fixes promise (docs/agent-notes/v2-fix-ui.md).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { T0, makeFarm, coopHarness } from './helpers.js';
import { installDom, textOf } from './ui-qa2-dom.js';
import { controllerRig } from './helpers/ui-shell.js';
import { ERR } from '../shared/net/protocol.js';
import { resetGrid } from '../shared/rules/grid.js';
import { xpForLevel } from '../shared/content/index.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const css = (f) => read(`public/css/${f}.css`);
const wait = (ms) => new Promise((f) => { setTimeout(f, ms); });
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); } };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

/** Both stores in step on a farm whose `n` plots stand in rows from (20, 20), each with the crop `crop(i)` (null: empty). */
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

test('D-4: a slider in the hand stays there while the partner changes the farm; the list is redrawn when the finger lets go', async () => {
  const document = installDom();
  const { createKit } = await import('../public/js/ui/panels/kit.js');
  const kit = createKit({ store: { state: makeFarm(), pid: 'p1' }, now: () => T0, act() {}, ui: {} });
  const root = document.createElement('div');
  document.body.append(root);
  let n = 1;
  let drawn = 0;
  const update = kit.memo(root, () => n, () => { drawn += 1; const i = document.createElement('input'); i.type = 'range'; root.replaceChildren(i); });
  update();
  const slider = root.childNodes[0];
  root.dispatch('pointerdown', { target: slider });
  for (n = 2; n < 6; n++) update();
  assert.equal(root.childNodes[0], slider, 'the same slider under the finger');
  assert.equal(drawn, 1);
  slider.dispatch('pointerup');
  await wait(5);
  assert.equal(drawn, 2, 'once, with what the farm is now');
  n = 9;
  update();
  assert.equal(drawn, 3, 'and at once again');
  // a press on anything else holds nothing back
  root.dispatch('pointerdown', { target: root });
  n = 10;
  update();
  assert.equal(drawn, 4);
});

test('D-1: what I was moving is gone: the hand lets go of it, once, and a new "Place" is not dead', async () => {
  const r = await controllerRig();
  const id = Object.keys(r.store.state.farm.objects).find((k) => r.store.state.farm.objects[k].def !== 'plot' && r.store.state.farm.objects[k].x !== undefined);
  const plot = Object.keys(r.store.state.farm.objects).find((k) => r.store.state.farm.objects[k].def === 'plot');
  r.c.setTool('hammer');
  const o = r.store.state.farm.objects[plot];
  r.ptr.click(o.x, o.z);
  assert.equal(r.c.tool.build?.moveId, plot, 'in my hand');
  assert.equal(r.c.letGo(plot), false, 'nothing went yet');
  delete r.store.state.farm.objects[plot];
  resetGrid(r.store.state);
  r.store.emit('change', { ids: new Set([plot]), topics: new Set(['objects']), source: 'server', pending: 0 });
  assert.notEqual(r.c.tool.build?.moveId, plot);
  assert.equal(r.c.letGo(id), false);
  assert.equal(r.c.letGo(plot), true, 'the line may say who');
  assert.equal(r.c.letGo(plot), false, 'and says it once');
});

test('D-5: a sweep\'s tally says what the farm took, not what the phone forecast', async () => {
  const r = await controllerRig();
  field(r.h, 20, () => wheat(r.h.clock.now()));
  const seen = [];
  r.c.on('stroke', (s) => { if (s.active === false) seen.push(s); });
  // the partner's harvest of eight of them is at the server first; my phone does not know
  for (let i = 0; i < 8; i++) r.h.b.store.act('harvest', { ids: [`pt00${i}`] });
  r.h.deliverToServer(r.h.b);
  r.c.setTool('hand');
  r.ptr.down(20, 20);
  for (const z of [20, 21]) for (let k = 0; k < 10; k++) { r.ptr.move(z === 20 ? 20 + k : 29 - k, z); r.w.frame(); }
  r.ptr.up(20, 21);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].reaped, 20, 'what this phone saw');
  r.h.flush();
  await wait(5);
  assert.equal(seen.length, 2, 'the answer corrects the line');
  assert.equal(seen[1].again, true, '(no second chime)');
  const mine = r.h.state.farm.stats?.['harvest.wheat'];
  assert.equal(seen[1].reaped, 12);
  assert.ok(seen[1].xp < seen[0].xp);
  assert.ok(mine === undefined || mine >= 12);
});

test('D-5: "Bring it all in" waits for the last answers: two cards add up to what the farm got', async () => {
  const { createBringIn, readyNow, trueSum } = await import('../public/js/game/bring-in.js');
  const h = coopHarness({ seed: 11 });
  field(h, 40, () => wheat(h.clock.now()));
  const xp0 = h.state.farm.xp;
  const runs = [h.a, h.b].map((c) => { const x = { end: null }; x.run = createBringIn({ store: c.store, items: readyNow(c.store.state, c.store.ctx(c.store.now(), 1)).items, from: { x: 32, z: 32 }, onEnd: (t) => { x.end = t; } }); return x; });
  let late = 0;
  for (let k = 0; k < 600 && runs.some((x) => !x.end); k++) {
    h.clock.advance?.(16);
    for (const x of runs) if (!x.end) x.run.frame(16);
    // a phone's line: the answers are six frames behind
    if (k % 6 === 0) { h.flush(); late += 1; }
  }
  assert.ok(late > 0 && runs.every((x) => x.end));
  assert.equal(runs[0].end.plots + runs[1].end.plots, 40, `${runs[0].end.plots} + ${runs[1].end.plots}`);
  assert.equal(runs[0].end.xp + runs[1].end.xp, h.state.farm.xp - xp0);
  // an act the farm took half of
  const ev = (id) => ({ e: 'harvested', id, qty: 2, xp: 5 });
  const was = { plots: 4, xp: 20, coins: 0, units: 8, prized: 0, row: 'plots', ev: ['a', 'b', 'c', 'd'].map(ev) };
  assert.equal(trueSum(was, 'plots', was.ev), was);
  const now = trueSum(was, 'plots', [ev('a')]);
  assert.deepEqual([now.plots, now.units, now.xp], [1, 2, 5]);
});

test('D-5: the words after a sale or a planting wait for the farm\'s answer, a second and a half at most', async () => {
  const { answers } = await import('../public/js/game/answers.js');
  const h = field(coopHarness({ seed: 5 }), 4, () => null);
  const st = h.a.store;
  const heard = answers(st);
  h.b.store.act('plant', { ids: ['pt000', 'pt001'], crop: 'wheat' });
  h.deliverToServer(h.b);
  const acts = new Map();
  for (const ids of [['pt000', 'pt001'], ['pt002', 'pt003']]) { const r = st.act('plant', { ids, crop: 'wheat' }); assert.ok(r.ok); acts.set(st.seq, r.tx.events); }
  let said = null;
  heard.after(acts, (ev) => { said = ev.filter((e) => e.e === 'planted').length; });
  assert.equal(said, null, 'not before the farm answered');
  h.flush();
  await wait(60);
  assert.equal(said, 2);
  // nobody answers
  const r = st.act('harvest', { ids: ['pt000'] });
  assert.equal(r.ok, false);
  const quiet = answers(st);
  h.state.farm.objects.pt000.crop.readyAt = 0;
  st.state.farm.objects.pt000.crop.readyAt = 0;
  const own = st.act('harvest', { ids: ['pt000'] });
  let n = null;
  quiet.after(new Map([[st.seq, own.tx.events]]), (ev) => { n = ev.filter((e) => e.e === 'harvested').length; }, 50);
  await wait(110);
  assert.equal(n, 1, 'then this phone\'s own count stands');
  // a refused stroke names all it held ("got to 8 of these first" stood there for 56 plots)
  assert.match(read('public/js/game/feedback.js'), /race\.n \+= Array\.isArray\(r\.args\?\.ids\)/);
});

test('D-6: the one who came second to the machine reads who bought it', async () => {
  installDom().body.replaceChildren();
  const { h } = await import('../public/js/ui/dom.js');
  document.body.append(h('div#hud', h('div#toasts'), h('div#banners')));
  const { createToasts } = await import('../public/js/ui/toasts.js');
  const s = makeFarm();
  s.players.p2 = { ...structuredClone(s.players.p1), name: 'Mia' };
  const T = createToasts({ store: { state: s, pid: 'p1' }, ui: { panels: { top: () => null, on: () => () => {} } } }, () => 'The price just changed. Take another look.');
  const said = () => textOf(document.getElementById('toasts'));
  T.toast(ERR.PRICE, { by: 'p2', type: 'buyMachine', args: { id: 'tractor' } });
  assert.match(said(), /Mia just bought the Tractor/);
  assert.doesNotMatch(said(), /price/);
  T.toast(ERR.PRICE, { by: 'p2', type: 'enrichSoil', args: { ids: ['a'] } });
  assert.doesNotMatch(said(), /price just changed/, 'the same plots painted: a lost race like the others');
  // no bracket that a line can break behind
  for (const l of ['en', 'bg']) assert.doesNotMatch(read(`public/js/i18n/${l}/toasts.js`), /'toasts\.wasHere': '[^']*\(/);
});

test('D-7: a page that leaves for the back/forward cache closes its line in both modes', () => {
  assert.match(read('public/js/main.js'), /\n {2}addEventListener\('pagehide', \(e\) => \{ if \(e\.persisted && !gated\) socket\.drop\(\); \}\);/);
});

test('S-1, R-3, D-3: a look at the new things does not answer the welcome card; what the partner brought in is said on it', async () => {
  const document = installDom();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  mem.clear();
  try {
    const { createRecap } = await import('../public/js/ui/recap.js');
    const h = coopHarness({ seed: 3 });
    const now = h.clock.now();
    h.state.players.p1.joinedAt = now - 9e9;
    h.state.players.p1.lastSeenAt = now - 9 * 3_600_000;
    h.state.players.p1.seenLevel = 1;
    field(h, 40, () => wheat(now));
    const st = h.a.store;
    const specs = {};
    let top = null;
    let body = null;
    let card = null;
    const opened = [];
    const panels = { register: (n, x) => { specs[n] = x; }, top: () => top, has: () => true, on: () => () => {},
      open: (n) => { opened.push(n); top = n; if (n === 'recap') { body = document.createElement('div'); document.body.append(body); card = specs.recap.mount(body, { close: () => panels.close() }); } return true; },
      close: () => { const n = top; top = null; specs[n]?.onClose?.(); } };
    const { createIdle } = await import('../public/js/ui/idle.js');
    const ui = { panels, toast() {} };
    ui.whenIdle = createIdle({ ui, controller: {}, win: {} }).when;
    const S = { store: st, ui, controller: { do() {} }, view: { fx: {} } };
    createRecap(S).onWelcome();
    for (let k = 0; k < 40 && !opened.length; k++) { mock.timers.tick(100); await new Promise((f) => { setImmediate(f); }); }
    assert.deepEqual(opened, ['recap']);
    assert.match(textOf(body), /Bring it all in/);
    const blue = body.querySelector('.btn--sky');
    assert.ok(blue, 'there is something new to look at');
    blue.click();
    assert.equal(opened.length, 2);
    assert.ok(![...mem.values()].some((v) => JSON.parse(v)[`p1:${now - 9e9}`]?.owed === null), 'the absence is still owed its card');
    panels.close();
    mock.timers.tick(900);
    assert.equal(opened.at(-1), 'recap', 'the card is back');
    assert.match(textOf(body), /Bring it all in/);
    assert.ok(!body.querySelector('.btn--sky'), 'without what was looked at');
    // the partner brings everything in while this one reads
    for (let i = 0; i < 40; i += 8) h.b.store.act('harvest', { ids: Array.from({ length: 8 }, (_, k) => `pt${String(i + k).padStart(3, '0')}`) });
    h.flush();
    card.update();
    assert.equal(body.querySelector('.recap-bring').disabled, true);
    assert.match(textOf(body), /all in already/);
  } finally { mock.timers.reset(); }
});

test('R-4: the tally card\'s "Replant and feed" follows the farm, and a press with nothing left says so', () => {
  const src = read('public/js/ui/bring-in.js');
  assert.match(src, /topics: \['objects', 'inventory', 'wallet'\]/);
  assert.match(src, /carryOn\(next\(\), want\)/, 'the plan of the press, not of the opening');
  assert.match(src, /update\(\) \{ if \(picks\.length\) \{ plan = next\(\); paint\(\); \} \}/);
  assert.match(css('feel'), /\.bring-price\[hidden\] \{ display: none; \}/);
});

test('S-3, S-4, S-14: the swipe is shown on what is ripe, or says when; the other new things stay in the Farm book', async () => {
  installDom();
  const { nextRipe, inMinutes, v2Tiles, v2Panel } = await import('../public/js/ui/v2-news.js');
  const h = field(coopHarness({ seed: 9 }), 6, (i) => (i < 5 ? wheat(T0, false) : null));
  const st = h.a.store;
  st.now = () => T0;
  assert.equal(nextRipe(st.state, T0) - T0, 35 * 60_000 + 46_000);
  assert.equal(inMinutes(35 * 60_000 + 46_000), '36m');
  assert.equal(inMinutes(45_000), '45s');
  const said = [];
  const looks = [];
  const S = { store: st, news: {}, view: { focus: (x, z) => looks.push([x, z]) }, controller: { setTool() {} }, ui: { toast: (x) => said.push(x), panels: { has: () => true, open: (n) => said.push(n) } } };
  v2Tiles(S)[0].show();
  assert.match(said.at(-1), /Nothing is ripe yet.*36m/);
  st.state.farm.objects.pt003.crop.readyAt = T0 - 1;
  assert.equal(nextRipe(st.state, T0), T0);
  v2Tiles(S)[0].show();
  assert.deepEqual(looks.at(-1), [st.state.farm.objects.pt003.x, st.state.farm.objects.pt003.z], 'the ripe one');
  assert.doesNotMatch(said.at(-1), /Nothing is ripe/);
  for (const o of Object.values(st.state.farm.objects)) if (o.crop) o.crop = null;
  assert.equal(nextRipe(st.state, T0), null);
  // the card tells the Farm book which one was looked at
  const body = document.createElement('div');
  let closed = 0;
  v2Panel(S).mount(body, { close: () => { closed += 1; } });
  assert.match(textOf(body), /for 4,000 coins/, 'what golden soil is, and what it costs');
  body.querySelectorAll('.btn--sky')[1].click();
  assert.deepEqual([closed, S.news.v2look.id, S.news.v2look.of], [1, 'shed', v2Tiles(S).length]);
});

test('S-5: the price in the tally is a price, and a long one takes a second line', async () => {
  for (const l of ['en', 'bg']) assert.match(read(`public/js/i18n/${l}/v2-moments.js`), /'v2-moments\.tally\.seeds': '[^']*−\{n\}'/);
  assert.match(css('feel'), /@media \(max-width: 600px\) \{ \.stroke-chip\.tally \{ flex-wrap: wrap;/);
});

test('S-6, D-9: a line keeps the end of the screen it came up at; the card waits until it was read', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const real = globalThis.matchMedia;
  try {
    const document = installDom();
    globalThis.matchMedia = (q) => ({ matches: /max-width: 600px/.test(q), addEventListener() {}, removeEventListener() {} });
    const { h } = await import('../public/js/ui/dom.js');
    const { createToasts } = await import('../public/js/ui/toasts.js');
    document.body.append(h('div#hud', h('div#toasts'), h('div#banners')));
    const T = createToasts({ store: { state: makeFarm(), pid: 'p1' }, ui: { panels: { top: () => null, on: () => () => {} } } }, (c) => c);
    const box = document.getElementById('toasts');
    const cards = () => document.getElementById('banners').querySelectorAll('.unlock-banner').length;
    T.toast('You replanted 95 plots', { ms: 2000 });
    assert.ok(!box.classList.contains('at-foot'));
    const card = { kind: 'quest', id: 'q', ribbon: 'Quest complete!', things: [{ icon: 'coins', name: '55 coins' }], message: 'x', ttl: 6000 };
    T.banner(card);
    assert.equal(cards(), 0, 'the line is being read');
    mock.timers.tick(1500);
    assert.ok(!box.classList.contains('at-foot') && cards() === 0);
    for (let k = 0; k < 15; k++) mock.timers.tick(100);
    assert.equal(cards(), 1, 'then the card');
    T.toast('One more', { ms: 2000 });
    assert.ok(box.classList.contains('at-foot'), 'a line that comes with a card up goes over the bar');
  } finally { globalThis.matchMedia = real; mock.timers.reset(); }
  // nothing but the line itself moves it: no class of the HUD does
  assert.doesNotMatch(css('mobile'), /has-big-banner/);
  assert.match(read('public/js/ui/toasts.js'), /'\.seed-pop, \.undo-chip, \.hud-bl \.feed li'/, 'the partner\'s "Thanks" is a floor too');
});

test('S-7, S-9, S-12, D-8, R-5: what lies on what, and what is large enough to read', () => {
  assert.match(css('shell'), /#pointers\.under-stroke > \.pointer\.ui \{ opacity: 0;/);
  const mobile = css('mobile');
  // the show is drawn smaller on a phone; its small print still is 13 px
  for (const [scale, rem] of [[0.62, 1.375], [0.5, 1.6875]]) {
    assert.match(mobile, new RegExp(`\\.lvl \\{ scale: ${String(scale).slice(1).replace('.', '\\.')}; \\}[\\s\\S]{0,200}\\.lvl \\.sub, \\.lvl \\.lvl-chip, \\.lvl \\.lvl-bloom \\{ font-size: ${rem}rem; \\}`));
    assert.ok(rem * 16 * scale >= 13, `${rem * 16 * scale}`);
  }
  assert.match(css('feel'), /@media \(max-width: 600px\), \(max-height: 500px\) \{ \.rosette \{ animation: card-in 300ms var\(--ease-out\) both; \} \}/);
  assert.equal(mobile.match(/#hud\.has-hint[.\w-]* \.hud-bl \{ bottom:/g).length, 2, 'upright and on its side');
  assert.match(css('feel'), /\.snacks\.top:not\(\.beside-sheet\) \{[^}]*right: calc\(var\(--safe, 16px\) \+ 56px/);
});

test('S-10: with no room beside the title the pip says only what came in', () => {
  assert.match(read('public/js/ui/toasts.js'), /const over = \(\) => x && wide\(\) > end - r\.right - 16;\n\s+if \(over\(\) && reward\) el\.textContent = `✓ \$\{say\(reward\.name\)\}`;/);
});

test('S-13: "Play" is seen to be pressed before the work begins, and is free again after a refusal', async () => {
  const src = read('public/js/ui/index.js');
  assert.match(src, /slotBusy\(b\);\n\s+afterPaint\(\(\) => pick\(pid, \.\.\.a\)\);/);
  assert.match(src, /slotError\(code\) \{[\s\S]{0,140}slotBusy\(\);/);
  assert.match(css('shell'), /\.slot \.busy::after \{[^}]*animation: rays-spin/);
  assert.ok([...['shell', 'style', 'feel']].some((f) => css(f).includes('@keyframes rays-spin')));
});

test('R-7: the hint under a workshop\'s queue is there from the opening or not at all: "Make" never slides from under the finger', () => {
  const src = read('public/js/ui/panels/building.js');
  assert.equal((src.match(/qtip\.hidden = !\(tipOn \?\?= /g) ?? []).length, 2);
  assert.doesNotMatch(src, /qtip\.hidden = (true|!canOrder)/);
});
