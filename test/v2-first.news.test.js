// Version 2, lane first: "New in version 2" comes once to a farmer who knew the farm before it, as a chip that never
// opens anything by itself; the four pictures' "Show me" lead to places that exist; and the first five levels name one
// new thing each.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './ui-qa2-dom.js';

const document = installDom();
document.documentElement = { lang: 'en' };
globalThis.window ??= globalThis;
globalThis.addEventListener ??= () => {};
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => kept.delete(k) };
const { makeFarm, T0 } = await import('./helpers.js');
const { farmAt, actOk } = await import('./helpers/rules-goals.js');
const { LEVELS } = await import('../shared/content/levels.js');
const { V2_SINCE } = await import('../shared/content/features.js');
const { nextSystemCard, knewV1, v2NewsDue } = await import('../shared/rules/actions/social.js');
const { createLevelup, newsAt } = await import('../public/js/ui/levelup.js');
const { v2Tiles, v2Panel } = await import('../public/js/ui/v2-news.js');

test('the rules: before any other card, once, and only for who joined before version 2', () => {
  const s = farmAt(12);
  s.players.p1.seen.cards.market = 1;                       // a card seen a minute of play ago does not hold it back
  assert.ok(T0 < V2_SINCE, 'the test farm is an old one');
  assert.equal(knewV1(s, 'p1'), true);
  assert.equal(nextSystemCard(s, 'p1', { now: T0 }), 'new_2_0');
  actOk(s, 'markSeen', { kind: 'card', id: 'new_2_0' }, { pid: 'p1', now: T0 });
  assert.equal(v2NewsDue(s, 'p1'), false);
  assert.equal(v2NewsDue(s, 'p2'), true, 'each farmer for themselves');
  s.players.p1.play.n += 1000;
  assert.notEqual(nextSystemCard(s, 'p1', { now: T0 }), 'new_2_0');
  s.players.p2.joinedAt = V2_SINCE;
  assert.equal(knewV1(s, 'p2'), false, 'a farmer of version 2 has nothing to be told');
  const fresh = farmAt(1);
  assert.equal(knewV1(fresh, 'p1'), false, 'a farm that never left level 1 learns it from Grandma');
});

function env(level = 12) {
  document.body.replaceChildren();
  for (const id of ['celebrate', 'banners']) { const d = document.createElement('div'); d.id = id; document.body.append(d); }
  const s = makeFarm();
  s.farm.xp = LEVELS[level - 1].xp;
  s.players.p1.seen = { ...s.players.p1.seen, lvl: level };
  s.players.p1.play = { ...s.players.p1.play, n: 500, card: 0 };
  const log = { banners: [], done: [], opened: [], tools: [], focus: [], toasts: [] };
  const specs = {};
  const S = {
    store: { state: s, pid: 'p1', now: () => T0 + 60_000, on: () => () => {}, subscribe: () => () => {} },
    view: { fx: { play() {} }, focus: (x, z) => log.focus.push([x, z]) },
    controller: { do: (type, args) => { log.done.push([type, args]); if (args.kind === 'card') s.players.p1.seen.cards[args.id] = 1; }, haptic() {}, setTool: (x) => log.tools.push(x) },
    ui: { banner: (spec) => { log.banners.push(spec); return { el: null, close() {} }; }, toast: (x) => log.toasts.push(x),
      panels: { register: (n, spec) => { specs[n] = spec; }, has: (n) => Object.hasOwn(specs, n) || n === 'shed', open: (n, args) => log.opened.push([n, args]), top: () => null },
      layout: { is: () => false, renderBadge() {} } },
    tutorial: { active: () => false },
  };
  return { s, S, log, specs };
}

test('the chip opens the pictures at once; nobody touching it leaves it for the next visit and in the Farm book, twice at most', () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const clock = mock.method(performance, 'now', () => ms);
  let ms = 1000;
  try {
    for (const visit of [1, 2]) {
      const e = env();
      createLevelup(e.S);
      ms += 20_000;
      mock.timers.tick(15_000);
      assert.equal(e.log.banners.length, 1, `visit ${visit}: one chip`);
      const spec = e.log.banners[0];
      assert.equal(spec.id, 'card-new_2_0');
      assert.equal(spec.chip.title(), 'New in version 2');
      assert.deepEqual(e.log.opened, [], 'nothing opens by itself');
      spec.chip.fn();
      assert.deepEqual(e.log.opened, [['v2', undefined]]);
      ms += 10_000;
      spec.onClose();
      assert.equal(e.log.done.length, visit === 1 ? 0 : 1, `visit ${visit}: ${visit === 1 ? 'it comes once more' : 'enough'}`);
      assert.equal(Boolean(e.S.news.v2strip(() => {})), visit === 1);
      mock.timers.tick(120_000);
      assert.equal(e.log.banners.filter((b) => b.id === 'card-new_2_0').length, 1, 'once a visit');
    }
    // sent away with its x: that was an answer
    kept.clear();
    const e = env();
    createLevelup(e.S);
    ms += 20_000;
    mock.timers.tick(15_000);
    ms += 2000;
    e.log.banners[0].onClose();
    assert.deepEqual(e.log.done, [['markSeen', { kind: 'card', id: 'new_2_0' }]]);
    // and so is having looked at the pictures
    const f = env();
    createLevelup(f.S);
    f.specs.v2.onClose();
    f.specs.v2.onClose();
    assert.deepEqual(f.log.done, [['markSeen', { kind: 'card', id: 'new_2_0' }]], 'once');
  } finally { clock.mock.restore(); mock.timers.reset(); }
});

test('the four pictures: a Show me only where the place is there; the swipe shows a plot in the middle of the field', () => {
  const e = env();
  e.s.farm.event = { ...(e.s.farm.event ?? {}), id: null };
  assert.deepEqual(v2Tiles(e.S).map((x) => x.id), ['swipe', 'shed', 'soil'], 'no Winter Lights outside its window');
  const body = document.createElement('div');
  let closed = 0;
  v2Panel(e.S).mount(body, { close: () => { closed++; } });
  const buttons = body.querySelectorAll('.v2n-tile .btn');
  assert.equal(buttons.length, 3);
  buttons[0].click();
  assert.equal(closed, 1, 'the sheet goes first');
  assert.deepEqual(e.log.tools, ['hand']);
  assert.equal(e.log.focus.length, 1);
  assert.equal(e.log.toasts.length, 1);
  buttons[2].click();
  assert.deepEqual(e.log.opened.at(-1), ['shed', { machine: 'soil' }]);
  e.S.ui.panels.has = () => false;
  assert.equal(v2Tiles(e.S).find((x) => x.id === 'shed').show, null);
});

test('levels 2 to 5 name one new thing each', () => {
  assert.deepEqual([2, 3, 4, 5].map((l) => newsAt(l).map((x) => x.id)), [['carrot'], ['mill'], ['apple_tree'], ['creek_hill']]);
  assert.ok(newsAt(6).length > 1, 'from level 6 on the card with everything');
});
