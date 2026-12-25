// Version 2, moments lane: while a show has the stage ("Bring it all in", its flight and its tally) no card lies over it:
// what the crates and quests bring waits and comes when the show is over (ui/toasts.js holdCards).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './ui-qa2-dom.js';

const document = installDom();
document.addEventListener ??= () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.innerWidth = 390; globalThis.innerHeight = 844;
const { h } = await import('../public/js/ui/dom.js');
const { createToasts } = await import('../public/js/ui/toasts.js');

test('a card waits for the end of the show, even one that may lie over a panel; an urgent one never waits', () => {
  document.body.replaceChildren(h('canvas#world'), h('div#hud', h('div.toasts#toasts'), h('div.banners#banners')));
  const toasts = createToasts({ store: { state: { players: {} }, pid: 'p1' }, ui: { panels: { top: () => null, on: () => () => {} } } }, (c) => c);
  const cards = () => document.getElementById('banners').children.filter((el) => el.classList.contains('unlock-banner')).map((el) => el.dataset.id);
  toasts.holdCards(true);
  toasts.banner({ id: 'loot', kind: 'loot', message: 'A rare find', over: true, ttl: 100 });
  toasts.banner({ id: 'quest', kind: 'quest', message: 'Quest done', ttl: 100 });
  assert.deepEqual(cards(), [], 'nothing over the show');
  toasts.banner({ id: 'now', kind: 'info', message: 'The server is about to restart', urgent: true, ttl: 100 });
  assert.deepEqual(cards(), ['now']);
  toasts.closeBanner('now');
  toasts.holdCards(false);
  assert.deepEqual(cards().filter((id) => id !== 'now').sort(), ['loot', 'quest'], 'both come');
});

test('a line that has to be said (ui.whenFree) waits for the end of the show too, once', async () => {
  const { ui } = await import('../public/js/ui/index.js');
  const said = [];
  ui.whenFree(() => said.push('now'));
  ui.holdMoments(true);
  ui.whenFree(() => said.push('later'));
  assert.equal(ui.momentsHeld, true);
  assert.deepEqual(said, ['now']);
  ui.holdMoments(false);
  ui.holdMoments(false);
  assert.deepEqual(said, ['now', 'later']);
});
