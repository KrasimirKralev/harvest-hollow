// version 2, phase 2 (lane playui): the golden soil brush (game/soil-brush.js). What a layer costs is the rules'
// (test/v2-season*.test.js); here: one action per stroke, for the price that ran with the finger, and nothing for a
// stroke that was let go.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T0, makeFarm } from './helpers.js';
import { runAction, makeCtx } from '../shared/rules/index.js';
import { xpForLevel } from '../shared/content/index.js';
import { softCopy } from '../public/js/ui/dialogs.js';
import { createSoilBrush, soilTotals } from '../public/js/game/soil-brush.js';

function setup({ level = 15, coins = 100_000 } = {}) {
  const s = makeFarm();
  s.farm.xp = xpForLevel(level);
  s.farm.wallet.coins = coins;
  const plots = Object.entries(s.farm.objects).filter(([, o]) => o.def === 'plot').map(([id, o]) => ({ kind: 'object', id, x: o.x, z: o.z, px: o.x + 0.5, pz: o.z + 0.5 }))
    .sort((a, b) => a.z - b.z || a.x - b.x);
  const sent = [];
  const toasts = [];
  let hl = [];
  let changed = () => {};
  const brush = createSoilBrush({ store: { state: s, ready: true, on: (_, fn) => { changed = fn; } }, view: { highlight: (t) => { hl = t; } }, toast: (x) => toasts.push(x),
    perform: (type, args) => { sent.push([type, args]); return runAction(s, { type, args: { ...args, confirm: ['BIG_SPEND'] } }, makeCtx(s, { now: T0, pid: 'p1', cid: 'zz', seq: sent.length, grace: 0 })); } });
  const seen = [];
  brush.on('soil', (n) => seen.push(n));
  return { s, plots, brush, sent, toasts, seen, hl: () => hl, change: () => changed() };
}

test('a stroke gathers the plots it crosses, says their price, and pays exactly that once', () => {
  const { s, plots, brush, sent, seen, hl, change } = setup();
  const row = plots.filter((p) => p.z === plots[0].z);
  assert.ok(row.length >= 2);
  assert.ok(brush.start());
  assert.ok(brush.begin(row[0]));
  brush.move(row.at(-1));                                              // the ones between are crossed on the way
  const shown = seen.at(-1);
  assert.equal(shown.n, row.length);
  assert.equal(hl().length, row.length, 'gold lies under the finger');
  assert.equal(sent.length, 0, 'nothing is sent while the finger is down');
  const was = s.farm.wallet.coins;
  assert.ok(brush.lift().ok);
  assert.equal(sent.length, 1);
  assert.equal(was - s.farm.wallet.coins, shown.coins);
  assert.ok(row.every((p) => s.farm.objects[p.id].soil === 1));
  assert.equal(hl().length, 0);
  assert.equal(soilTotals(s).layers, row.length);
  assert.ok(brush.active, 'the brush stays in hand');
  assert.match(brush.text, /from 4,000/, 'some plots cost more now, and it says so');
  s.farm.xp = xpForLevel(20);
  s.farm.wallet.coins = 10_000_000;
  runAction(s, { type: 'enrichSoil', args: { ids: plots.filter((p) => !s.farm.objects[p.id].soil).map((p) => p.id), confirm: ['BIG_SPEND'] } }, makeCtx(s, { now: T0, pid: 'p2', cid: 'yy', seq: 1, grace: 0 }));
  const n = seen.length;
  change();
  assert.equal(seen.length, n + 1, 'the partner laid the rest: the line follows');
  assert.match(seen.at(-1).text, /: 12,000/);
  change();
  assert.equal(seen.length, n + 1, 'and is not drawn again for nothing');
});

test('a stroke let go (a second finger, Esc) pays nothing; the coins end where they end', () => {
  const { plots, brush, sent, seen } = setup({ coins: 9000 });
  const row = plots.filter((p) => p.z === plots[0].z);
  brush.start();
  brush.begin(row[0]);
  brush.move(row.at(-1));
  assert.equal(seen.at(-1).n, 2, '9,000 coins are two plots');
  assert.equal(seen.at(-1).short, row.length > 2);
  assert.equal(brush.lift(true), null);
  assert.equal(sent.length, 0);
  brush.begin(row[0]);
  brush.move(row.at(-1));
  brush.lift();
  assert.deepEqual(sent[0][1].ids.length, 2, 'only what the price stood for');
});

test('before its level the brush does not start, and says from when; bare ground pans', () => {
  const low = setup({ level: 14 });
  assert.equal(low.brush.start(), false);
  assert.equal(low.brush.active, false);
  assert.match(low.toasts[0], /15/);
  const { brush, plots } = setup();
  brush.start();
  assert.equal(brush.begin({ kind: 'tile', x: 0, z: 0 }), false);
  assert.equal(brush.painting, false);
  assert.ok(brush.begin({ kind: 'object', id: 'the barn', x: 99, z: 99, px: plots[0].px, pz: plots[0].pz }), 'a roof in front of a plot: the plot under the finger');
  brush.begin(plots[0]);
  brush.cancel();
  assert.equal(brush.active, false);
});

test('the question about a big stroke names the plots, and promises no Undo it cannot keep', () => {
  const { s } = setup();
  const copy = softCopy('BIG_SPEND', { state: s, pid: 'p1', type: 'enrichSoil', args: { ids: ['a', 'b'] }, cost: { coins: 72_000, acorns: 0 }, now: T0 });
  assert.match(copy.lead, /2 plots/);
  assert.doesNotMatch(copy.fine, /10 minutes/);
  assert.match(softCopy('BIG_SPEND', { state: s, pid: 'p1', type: 'place', args: { def: 'bakery' }, cost: { coins: 72_000, acorns: 0 }, now: T0 }).fine, /10 minutes/);
});
