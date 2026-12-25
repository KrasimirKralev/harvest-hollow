// v2, life lane, glitch 4: what the farm unlocked while a farmer was away never covers the field again. The welcome-back
// card counts as read whatever closed it; anything else waits as "New" on the Farm book, once, until it is read. And the
// welcome-back card says a night of unopened balloon crates in one line.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './ui-qa2-dom.js';

const document = installDom();
document.documentElement = { lang: 'en' };
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const { makeFarm, T0 } = await import('./helpers.js');
const { LEVELS } = await import('../shared/content/levels.js');
const { createLevelup, unlocksFor } = await import('../public/js/ui/levelup.js');
const { createRecap } = await import('../public/js/ui/recap.js');
const { menuBadge } = await import('../public/js/ui/layout.js');
const { foldCrates, recap } = await import('../shared/rules/feed.js');
const { feedText } = await import('../public/js/ui/feed.js');
const { setLang } = await import('../public/js/i18n/index.js');

function env({ level, seen }) {
  document.body.replaceChildren();
  for (const id of ['celebrate', 'banners']) { const d = document.createElement('div'); d.id = id; document.body.append(d); }
  const s = makeFarm();
  s.farm.xp = LEVELS[level - 1].xp;
  s.players.p1.seen = { ...s.players.p1.seen, lvl: seen };
  s.players.p1.lastSeenAt = T0;
  const log = { banners: [], done: [], opened: [], badges: 0 };
  const specs = {};
  const handlers = {};
  const S = {
    store: { state: s, pid: 'p1', now: () => T0 + 40 * 60_000, on: (ev, fn) => { (handlers[ev] ||= []).push(fn); return () => {}; }, subscribe: () => () => {} },
    view: { fx: { play() {} }, focus() {} },
    controller: { do: (type, args) => { log.done.push([type, args]); if (type === 'markSeen' && args.kind === 'level') s.players.p1.seen.lvl = args.level; }, haptic() {} },
    ui: { banner: (spec) => { log.banners.push(spec.id); return { el: null, close() {} }; }, toast() {},
      panels: { register: (n, spec) => { specs[n] = spec; }, has: () => true, open: (n, args) => { log.opened.push([n, args]); }, top: () => null },
      layout: { is: () => false, renderBadge: () => { log.badges++; } } },
    tutorial: { active: () => false },
  };
  return { s, S, log, specs, welcome: () => { for (const fn of handlers.welcome ?? []) fn({}); } };
}
const textOf = (el) => el.textContent ?? '';
const mountSpec = (spec) => {
  const body = document.createElement('div');
  document.body.append(body);
  spec.mount(body, { close: () => spec.onClose() });
  return body;
};

test('news waits on the Farm book, survives reconnects without a card, and is over once the page was closed', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const e = env({ level: 8, seen: 5 });
    createLevelup(e.S);
    for (let i = 0; i < 3; i++) { e.welcome(); mock.timers.tick(20_000); }
    assert.deepEqual(e.log.banners.filter((id) => id.startsWith('level-')), [], 'no card on any welcome');
    const levels = e.S.news.levels();
    assert.ok(levels.length && levels[0] <= 8 && levels.at(-1) === 6, `news of ${levels}`);
    assert.deepEqual(menuBadge([], { news: true }), { text: 'New', tone: 'new' });
    assert.deepEqual(menuBadge([{ name: 'pets', dock: {}, badge: 3, badgeTone: 'calm' }], { news: true }), { text: 'New', tone: 'new' });
    assert.deepEqual(menuBadge([{ name: 'pets', dock: {}, badge: '!' }], { news: true }), { text: '!', tone: 'red' }, 'what needs you first');
    let closed = 0;
    const strip = e.S.news.strip(() => { closed++; });
    assert.match(textOf(strip), /New since level 6|New at level/);
    strip.click();
    assert.equal(closed, 1);
    assert.deepEqual(e.log.opened, [['news', undefined]]);
    const body = mountSpec(e.specs.news);
    for (const l of levels) for (const u of unlocksFor(l).things.slice(0, 1)) assert.ok(textOf(body).length > 10, u.id);
    e.specs.news.onClose();
    assert.deepEqual(e.log.done, [['markSeen', { kind: 'level', level: levels[0] }]]);
    assert.deepEqual(e.S.news.levels(), [], 'read');
    assert.equal(e.S.news.strip(() => {}), null);
    e.welcome();
    assert.deepEqual(e.S.news.levels(), []);
  } finally { mock.timers.reset(); }
});

test('the welcome-back card is read however it is closed (X, swipe, a tap beside it, Esc), and marks it once', () => {
  const e = env({ level: 8, seen: 5 });
  createRecap(e.S);
  mountSpec(e.specs.recap);
  e.specs.recap.onClose();                              // what the registry calls after any way of closing
  const level = e.log.done.filter(([t, a]) => t === 'markSeen' && a.kind === 'level');
  assert.equal(level.length, 1);
  assert.equal(e.s.players.p1.seen.lvl, level[0][1].level);
  const n = e.log.done.length;
  e.specs.recap.onClose();
  assert.equal(e.log.done.length, n, 'a second close says nothing');
});

test('a night of unopened balloon crates is one line with the total, and no longer pushes the partner out of the card', async () => {
  const row = (at, o) => ({ at, by: 'sys', k: 'crate', auto: 1, ...o });
  const rows = [row(1, { c: 100, a: 1 }), { at: 2, by: 'p2', k: 'harvest', item: 'wheat', q: 4 }, row(3, { c: 50, item: 'fertilizer', q: 2 }), row(4, { c: 25, item: 'fertilizer', q: 1 })];
  const out = foldCrates(rows);
  assert.deepEqual(out.map((r) => r.k), ['harvest', 'crate']);
  assert.deepEqual({ ...out[1], i: undefined }, { i: undefined, at: 4, by: 'sys', k: 'crate', auto: 1, n: 3, c: 175, a: 1, item: 'fertilizer', q: 3 });
  const one = rows.slice(0, 2);
  assert.equal(foldCrates(one), one, 'a single crate stays as it is');
  const s = makeFarm();
  assert.equal(feedText(out[1], s, 'p1').text, '3 unopened balloon crates went to the Barn: 175 coins, 1 Acorn and 3 Fertilizers');
  await setLang('bg');
  assert.match(feedText(out[1], s, 'p1').text, /^3 неотворени сандъчета от балона отидоха в хамбара: 175 монети/);
  await setLang('en');
  // through the rules: 40 crates after the partner's one line, and the line is still on the card
  s.players.p1.lastSeenAt = T0;
  const ring = {};
  ring[0] = { at: T0 + 1000, by: 'p2', k: 'harvest', item: 'wheat', q: 4 };
  for (let i = 1; i <= 40; i++) ring[i] = row(T0 + 1000 + i * 1000, { c: 10 });
  s.farm.feed = { n: 41, rows: ring };
  const did = recap(s, 'p1', T0 + 3_600_000).sections.find((x) => x.name === 'partnerDid').items;
  assert.deepEqual(did.map((r) => [r.k, r.n]), [['harvest', undefined], ['crate', 40]]);
});
