// Version 2, QA round 0, the ui area: what the fixes promise (docs/agent-notes/v2-fix-ui.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { T0, makeFarm } from './helpers.js';
import { controllerRig, plotsSorted, PX } from './helpers/ui-shell.js';
import { CONTENT, xpForLevel } from '../shared/content/index.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const N = 64;                                   // the rig's canvas shows 64 x 64 tiles
const wait = (ms) => new Promise((f) => { setTimeout(f, ms); });

test('0-14: the golden soil brush takes the map along at the edge as a sweep does, and paints what comes under a still finger', async () => {
  for (const kind of ['touch', 'mouse']) {
    const r = await controllerRig();
    const { store, w, c } = r;
    for (const s of [store.state, r.h.state]) { s.farm.xp = xpForLevel(20); s.farm.wallet.coins = 1_000_000; }
    const plots = plotsSorted(store.state).map((id) => store.state.farm.objects[id]);
    const x = plots[0].x;
    const col = plots.filter((o) => o.x === x);
    assert.ok(col.length >= 4, 'a column of plots');
    // a farm that moves: panned by one tile to the south, a point of the screen lies over the next tile
    let south = 0;
    let moves = 0;
    w.view.camera.pan = (a, b) => { south -= b; moves += 1; };
    for (const k of ['pick', 'probe']) {
      const real = w.view[k] ?? w.view.pick;
      w.view[k] = (n) => real.call(w.view, { x: n.x, y: n.y - (2 * south) / N });
    }
    const H = w.canvas.getBoundingClientRect().height;
    const p = (o) => ({ clientX: (o.x + 0.5) * PX, clientY: (o.z + 0.5) * PX });
    const send = (type, at) => w.canvas.dispatch(type, { pointerType: kind, pointerId: 5, button: 0, ...at, timeStamp: performance.now() });
    // the bottom bar begins just under the first plot
    w.view.insets = { top: 0, right: 0, left: 0, bottom: H - (p(col[0]).clientY + 30) };
    assert.ok(c.soil.start(), 'the brush is in hand');
    const seen = [];
    c.soil.on('soil', (n) => seen.push(n));
    send('pointerdown', p(col[0]));
    const low = { clientX: p(col[0]).clientX, clientY: p(col[0]).clientY + 17 };
    send('pointermove', low);
    w.frame();
    const had = seen.at(-1).n;
    assert.equal(moves, 0, `${kind}: a finger that has only just come there: still`);
    await wait(330);
    for (let i = 0; i < 200 && south < 3; i++) { w.frame(); await wait(4); }
    assert.ok(south > 1, `${kind}: the view follows`);
    assert.ok(seen.at(-1).n > had, `${kind}: plots came under the finger and joined the stroke (${had} -> ${seen.at(-1).n})`);
    // nothing more to paint: it stops by itself, a few tiles further
    let still = 0;
    for (let i = 0; i < 600 && still < 60; i++) { const k = moves; w.frame(); await wait(4); still = k === moves ? still + 1 : 0; }
    assert.ok(still >= 60, `${kind}: it gives up by itself`);
    const n = moves;
    // a second finger or Esc lets go, and the view with it
    c.soil.lift(true);
    w.frame();
    w.frame();
    assert.equal(moves, n);
    assert.ok(!c.soil.painting && c.soil.active);
    c.soil.cancel();
  }
});

test('0-2: the merchant has no tile in the Farm book; his panel stays, and Winter Lights brings its tile only while it runs', async () => {
  const { installYard } = await import('../public/js/ui/panels/yard.js');
  const specs = {};
  const s = makeFarm();
  s.farm.xp = xpForLevel(24);
  const store = { state: s, pid: 'p1', now: () => T0, on: () => () => {}, subscribe: () => () => {} };
  const off = installYard({ panels: { register(name, spec) { specs[name] = spec; return () => {}; }, badge() {}, top: () => null, isOpen: () => false } }, { store });
  try {
    assert.ok(specs.wagon && specs.wagon.title, 'the yard and Today still open it');
    assert.ok(!specs.wagon.dock, 'no tile');
    assert.ok(!specs.today.dock);
    assert.equal(specs.event.dock, null, 'no festival, no tile');
  } finally { off(); }
  for (const l of ['en', 'bg']) {
    const cat = (await import(`../public/js/i18n/${l}/v2-yard.js`)).default;
    assert.ok(!('v2-yard.wagon.dock' in cat), 'its word went with it');
  }
  // Today, the book's first line, leads to the whole wagon, bought or not
  assert.match(read('public/js/ui/panels/yard-panels.js'), /buyButton\(kit, ctx, d, 'btn--small'\), look\('wagon'\)\), \{ done: d\.mine, door: look\('wagon'\) \}/);
});

test('0-7: on a phone the action line stands in the place of Grandma\'s card, which keeps its room; one tap leaves her words up', () => {
  const css = read('public/css/mobile.css');
  const phone = css.slice(css.indexOf('a phone has one line over the bar'));
  const block = phone.slice(0, phone.indexOf('\n}\n'));
  assert.match(block, /@media \(max-width: 600px\), \(max-height: 500px\)/);
  assert.match(block, /body\.coach-on:not\(\.tray-open\) #hud\.has-stroke \.coach-slot \.coach \{ opacity: 0; visibility: hidden;/);
  assert.match(block, /body\.coach-on:not\(\.tray-open\) #hud\.has-stroke #stroke-chip \{ position: absolute; \}/, 'out of the stack: the card never moves');
  assert.ok(!/display: none/.test(block), 'the card keeps its room: --coach-up and the right column stand still');
  assert.match(read('public/js/ui/toolbar.js'), /chip\.hidden && c\.n < 2 && isPhone\(\) && document\.body\.classList\.contains\('coach-on'\)/);
});

test('0-8: Winter Lights in the feed and on the welcome card: a drawn picture, no emoji beside it, in both languages', async () => {
  const { feedText } = await import('../public/js/ui/feed.js');
  const fest = [...CONTENT.festivals.keys()][0];
  const s = makeFarm();
  const emoji = /[\u2600-\u27bf\ufe0f]|[\u{1f300}-\u{1faff}]/u;
  for (const row of [{ what: 'open' }, { what: 'snow', n: 1 }, { what: 'snow', n: 3 }, { what: 'snowman' }, { what: 'prize', n: 1 }, { what: 'end', n: 2 }]) {
    const ft = feedText({ k: 'event', id: fest, by: 'p2', at: T0, ...row }, s, 'p1');
    assert.ok(ft?.text, row.what);
    assert.doesNotMatch(ft.text, emoji, row.what);
    assert.ok(ft.icon && fs.existsSync(new URL(`../public/assets/icons/${ft.icon}.png`, import.meta.url)), `${row.what}: a drawn picture (${ft.icon})`);
  }
  for (const l of ['en', 'bg']) {
    const cat = (await import(`../public/js/i18n/${l}/v2-season.js`)).default;
    for (const [k, v] of Object.entries(cat)) if (k.startsWith('v2season.feed.')) for (const x of typeof v === 'string' ? [v] : Object.values(v)) assert.doesNotMatch(x, emoji, `${l} ${k}`);
  }
});

test('0-13: a small phone shows three whole recipes; Make and the queue\'s row keep their size', () => {
  const css = read('public/css/mobile-panels.css');
  const at = css.indexOf('@media (max-width: 600px) and (max-height: 760px)');
  assert.ok(at > css.indexOf('@media (max-width: 380px)'), 'after the narrow phone\'s rules, which it goes on from');
  const block = css.slice(at, css.indexOf('\n}\n', at));
  assert.match(block, /\.pn-recipe:not\(\.duet\) \.pn-recipe-art \{ width: 48px; height: 48px; \}/);
  assert.doesNotMatch(block, /pn-make|\.btn|pn-slot \{|font-size/, 'what a finger presses and what is read stay as they are');
});

test('0-4: which tabs the Market shows is learned without a price, before its first open, on the first load too', async () => {
  const { tabLive, marketPanel } = await import('../public/js/ui/panels/market.js');
  const s = makeFarm();
  s.farm.xp = xpForLevel(30);
  let reads = 0;
  const { objects } = s.farm;
  Object.defineProperty(s.farm, 'objects', { enumerable: true, configurable: true, get() { reads += 1; return objects; } });
  for (const tab of ['trees', 'animals', 'buildings', 'decor']) assert.equal(tabLive(s, tab), true, tab);
  assert.equal(reads, 0, 'the farm\'s things were not looked at, so nothing was priced');
  const pieces = [...marketPanel.warm(s, T0)];
  assert.ok(pieces.length >= 16, `${pieces.length} pieces`);
  for (const p of pieces) p();
  const c = read('public/js/ui/index.js');
  const from = c.indexOf('function* warmPanels()');
  const body = c.slice(from, c.indexOf('} });', from) + 400);
  assert.match(body, /\n    warm\.soon\(\);/, 'asked for once at the start: the first state came before it listened');
  assert.ok(body.indexOf('warmedAt = level;') > body.indexOf('piece();'), 'done is said last: a finger in between starts it over');
});
