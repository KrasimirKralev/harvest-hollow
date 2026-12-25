// Version 2, rules lane: every word the new rules need, in English and in Bulgarian (ui/machine-words.js, the feed, the
// Journal, the coin book, the partner's heads-up).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../public/js/i18n/index.js';
import * as W from '../public/js/ui/machine-words.js';
import { feedText } from '../public/js/ui/feed.js';
import { feedText as journalText, ledgerText } from '../public/js/ui/panels/goals-model.js';
import { bigSpendLine } from '../public/js/game/feedback.js';
import { MACHINES } from '../shared/content/index.js';
import { ERR } from '../shared/net/protocol.js';

async function both(fn) {
  try {
    const out = {};
    for (const l of ['en', 'bg']) {
      if (l === 'bg') await I.__loadForTest('bg'); else I.__setForTest('en');
      out[l] = fn(l);
    }
    return out;
  } finally { I.__setForTest('en'); }
}
const state = { players: { p1: { name: 'Ana' }, p2: { name: 'Ben' } }, farm: {} };
const cyr = (s, what) => assert.doesNotMatch(s.replace(/Ana|Ben/g, ''), /[A-Za-z{}]/, `${what}: ${s}`);

test('machines: names, one-liners, reach and tiers in both languages', async () => {
  const r = await both((l) => MACHINES.map((m) => {
    const words = [W.machineName(m.id), W.machineAbout(m.id), ...m.tiers.map((t) => W.reachText(m.id, t.reach)), W.tierText(2),
      W.nextWhy({ code: ERR.LOCKED, lvl: 18 }), W.nextWhy({ code: ERR.NO_COINS, coins: 380_000 })];
    if (l === 'bg') words.forEach((w) => cyr(w, m.id));
    return words;
  }));
  assert.deepEqual(r.en[0].slice(0, 5), ['Tractor', 'Harvests the ripe plots and plants them again', '24 plots a run', '48 plots a run', 'Every plot']);
  assert.equal(r.bg[0][0], 'Трактор');
  assert.equal(r.bg[0][4], 'Всички лехи');
  assert.equal(W.nextWhy({ code: null }), null);
});

test('what a run would do, "Feed all, 934 coins", and why a button is grey: never a bare code or a key', async () => {
  const tractor = { code: null, harvest: [{ crop: 'corn', plots: 20 }, { crop: 'wheat', plots: 9 }], plant: [{ crop: 'corn', plots: 29 }], coins: 4360, idle: 66 };
  const r = await both((l) => {
    const lines = [W.runText('tractor', tractor), W.idleText(tractor), W.runText('feedcart', { code: null, collect: 26, feed: 99, coins: 934 }),
      W.runText('foreman', { code: null, trays: 11, queue: 38 }), W.runText('shaker', { code: null, n: 1 }),
      W.feedAllText({ feed: 99, collect: 0, coins: 934 }), W.feedAllText({ feed: 99, collect: 26, coins: 934 }), W.feedAllText({ feed: 0, collect: 3, coins: 0 }),
      W.feedAllText({ feed: 3, collect: 0, coins: 0 }), W.refillText(), W.layoutText(), W.spreadText({ ids: ['a', 'b'] }), W.makeText({ runs: 2 })];
    const codes = { tractor: ['NOT_READY', 'EMPTY', 'NOT_FOUND', 'NO_COINS', 'LOCKED', 'STORAGE_FULL'],
      feedcart: ['NOT_READY', 'NOT_FOUND', 'NO_ITEMS', 'NO_COINS', 'STORAGE_FULL'], foreman: ['NO_ITEMS', 'QUEUE_FULL', 'EMPTY', 'NOT_FOUND'],
      refill: ['LOCKED', 'NO_ITEMS', 'QUEUE_FULL', 'EMPTY'], shaker: ['NOT_READY', 'NOT_FOUND', 'STORAGE_FULL'], spread: ['NOT_NEEDED', 'NO_ITEMS', 'LOCKED'] };
    for (const [what, list] of Object.entries(codes)) for (const c of list) lines.push(W.whyText(what, c));
    lines.push(W.whyText('tractor', 'EMPTY', { crop: 'layout' }));
    for (const s of lines) { assert.ok(s && !/v2-rules|err\./.test(s), s); if (l === 'bg') cyr(s, 'line'); }
    return lines;
  });
  assert.equal(r.en[0], 'Harvests 29 plots, plants 29 plots, and spends 4,360 coins on seeds');
  assert.equal(r.en[5], 'Feed all, 934 coins');
  assert.equal(r.bg[5], 'Нахрани всички, 934 монети');
  assert.equal(W.whyText('tractor', null), null);
  assert.equal(W.whyText('feedcart', ERR.BIG_SPEND), null, 'a question is no refusal');
  assert.equal(W.runText('tractor', { code: 'NOT_READY' }), '');
});

test('keep rules: the rule, what it sells next and who the goods wait for', async () => {
  const row = { item: 'wool', n: 20, floor: 20, qty: 61, coins: 18_361, claims: [], kept: 0 };
  const r = await both((l) => {
    const s = [W.ruleText(20), W.ruleSells(row), W.ruleSells({ ...row, qty: 0 }),
      W.ruleWaits({ ...row, floor: 31, claims: ['order', 'folk', 'town', 'restore', 'barge'].map((k) => ({ k, n: 6 })) }),
      W.ruleWaits({ ...row, floor: 40, kept: 40, claims: [] })];
    if (l === 'bg') s.forEach((x) => cyr(x, 'rule'));
    return s;
  });
  assert.deepEqual(r.en.slice(0, 2), ['Keep 20, sell the rest', 'Sells 61 Wool for 18,361 coins the next time you collect some']);
  assert.equal(W.ruleWaits(row), null);
});

test('the feed, the Journal, the coin book and the partner\'s heads-up say it in words', async () => {
  const rows = [{ k: 'auto', by: 'p1', item: 'carrot', q: 20 }, { k: 'auto', by: 'p1', item: 'carrot', q: 0 }, { k: 'auto', by: 'p1', item: 'wheat', q: 0 },
    { k: 'auto', by: 'p1', item: 'carrot', off: 1 }, ...MACHINES.flatMap((m) => [{ k: 'machine', by: 'p1', def: m.id, q: 1, c: 25_000 }, { k: 'machine', by: 'p1', def: m.id, q: 3, c: 1_800_000 }])];
  const r = await both((l) => {
    const lines = rows.flatMap((x) => [feedText({ at: 0, ...x }, state, 'p2').text, feedText({ at: 0, ...x }, state, 'p1').text, journalText({ at: 0, ...x }, state, 'p2')]);
    lines.push(ledgerText('sell:auto'), ...MACHINES.map((m) => ledgerText(`machine:${m.id}`)));
    lines.push(...MACHINES.map((m) => bigSpendLine([{ e: 'bigSpend', by: 'p1', coins: 1_800_000, acorns: 0, what: m.id }, { e: 'machineBought', id: m.id }], state, 'p1', 0).text));
    for (const s of lines) { assert.ok(s && !/v2-rules|\{|feedcart/.test(s), s); if (l === 'bg') cyr(s, 'line'); }
    return lines;
  });
  assert.deepEqual(r.en.slice(0, 2), ['keeps 20 Carrots and sells the rest', 'keep 20 Carrots and sell the rest']);
  assert.equal(r.en[3], 'sells all Carrots');
  assert.equal(r.bg[12], 'купи трактора за 25\u00a0000 монети');
  assert.match(r.bg.at(-4), /Ana купува трактор/);
});
