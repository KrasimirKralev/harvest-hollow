// Version 2, rules lane: a save written before the machines, the keep rules and the supplies shelf boots, loses nothing
// (the Farmhand's owners included) and a journal with the new actions replays to exactly the same farm after a crash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Persist } from '../server/persist.js';
import { loadFarm } from '../server/index.js';
import { validateState } from '../shared/rules/state.js';
import { available, barnCap, barnCount, isSupply, MAX_BATCH } from '../shared/rules/economy.js';
import { floorOf } from '../shared/rules/auto-sale.js';
import { machineView, lastMade } from '../shared/rules/actions/machines.js';
import { makeCtx, RULES_VERSION } from '../shared/rules/index.js';
import { xpForLevel } from '../shared/content/index.js';
import { tmpDataDir, plain, quiet } from './helpers/server.js';
import { placeDef, idsOf } from './helpers/rules.js';

const HOUR = 3_600_000;

function boot(dir, dev = false) {
  const persist = new Persist(dir, { log: quiet });
  const r = loadFarm(persist, { log: quiet, tz: 'Europe/Sofia', dev });
  r.engine.journal = persist;
  persist.openJournal();
  const save = () => persist.snapshot(() => ({ state: r.engine.state, server: r.engine.server, version: r.engine.v }));
  return { persist, ...r, save };
}
function act(f, type, args, cid = 'cidaaa') {
  f.engine.client(cid, 'p1', f.clock.now());
  const rec = f.engine.server.clients[cid];
  const r = f.engine.act({ pid: 'p1', cid }, { seq: rec.lastSeq + 1, type, args });
  assert.equal(r, null, `${type}: ${r && r.code}`);
}
const units = (s) => {
  const all = {};
  for (const box of [s.farm.inventory, s.farm.overflow]) for (const [k, n] of Object.entries(box)) all[k] = (all[k] ?? 0) + n;
  return Object.fromEntries(Object.entries(all).filter(([, n]) => n > 0).sort());
};
/** Rewrite farm.json in `dir` as a build before version 2 left it. */
function age(dir, change) {
  const file = path.join(dir, 'farm.json');
  const save = JSON.parse(fs.readFileSync(file, 'utf8'));
  const s = save.state;
  delete s.farm.auto;
  delete s.farm.machines;
  for (const o of Object.values(s.farm.objects)) delete o.last;
  change(s);
  fs.writeFileSync(file, JSON.stringify(save));
  return s;
}

test('an old farm with a crammed Barn, a Farmhand and workshops at work: every unit, coin and relic is there after the boot', async () => {
  const dir = tmpDataDir('v2-old-save');
  const f = boot(dir);
  f.engine.system('_join', { pid: 'p1', name: 'Ana' }, {}, { auth: { p1: { tokenHash: 'x'.repeat(64) } } });
  f.engine.state.farm.xp = xpForLevel(20);
  await f.save();
  await f.persist.close?.();
  const old = age(dir, (s) => {
    s.farm.relics.farmhand = { at: 1, by: 'p1' };
    s.farm.wallet.coins = 900_000;
    s.farm.keep = { wood: { n: 20, by: 'p1' } };
    // the old count: the Barn full of goods and supplies together, the rest waiting on the porch
    s.farm.inventory = { wheat: 60, wood: 200, chicken_feed: 40 };
    s.farm.overflow = { egg: 90, planks: 50, fertilizer: 330 };
    s.farm.mastery.bread = 12;
  });
  const g = boot(dir);
  const s = g.engine.state;
  assert.deepEqual(units(s), units(old));
  assert.equal(s.farm.wallet.coins, 900_000);
  assert.deepEqual(plain(s.farm.relics), old.farm.relics);
  assert.deepEqual([plain(s.farm.auto), plain(s.farm.machines), plain(s.farm.keep)], [{}, {}, old.farm.keep]);
  assert.equal(barnCount(s), 150, 'goods only');
  assert.ok(!Object.keys(s.farm.overflow).some(isSupply), 'no supply waits on the porch any more');
  assert.equal(s.farm.overflow.egg ?? 0, Math.max(0, 150 - barnCap(s)));
  assert.deepEqual(validateState(s), []);
  // a second boot changes nothing more
  await g.save();
  const once = plain(g.engine.state);
  assert.deepEqual(plain(boot(dir).engine.state), once);
});

test('a crash in the middle of version 2 play: machines, rules, feed and layouts replay to the same farm', async () => {
  const dir = tmpDataDir('v2-journal');
  const f = boot(dir);
  f.engine.system('_join', { pid: 'p1', name: 'Ana' }, {}, { auth: { p1: { tokenHash: 'x'.repeat(64) } } });
  await f.save();
  await f.persist.close?.();
  age(dir, (s) => { s.farm.xp = xpForLevel(29); s.farm.wallet.coins = 40_000_000; });
  const g = boot(dir, true);
  await g.save();
  const s = g.engine.state;
  const plots = Object.keys(s.farm.objects).filter((id) => s.farm.objects[id].def === 'plot' && !s.farm.objects[id].crop).sort().slice(0, MAX_BATCH);
  const C = { confirm: ['BIG_SPEND', 'RESERVED'] };
  for (let i = 0; i < 3; i++) act(g, 'buyMachine', { id: 'tractor', ...C });
  act(g, 'buyMachine', { id: 'foreman', ...C });
  act(g, 'plant', { ids: plots, crop: 'wheat' });
  act(g, 'rememberLayout', {});
  act(g, 'setKeep', { item: 'wheat', n: 3 });
  g.clock.warp(2 * HOUR);
  const now = g.clock.now();
  const v = machineView(s, 'tractor', makeCtx(s, { now, pid: 'p1', cid: 'view01', seq: 1, grace: 250 }), { crop: 'layout' }).run;
  assert.equal(v.code, null);
  act(g, 'runMachine', { id: 'tractor', crop: 'layout' });
  assert.equal(available(s, 'wheat'), floorOf(s, 'wheat', 3), 'the rule sold the rest');
  assert.ok(s.farm.stats['sold.wheat'] > 0);
  assert.deepEqual(validateState(s), []);
  // no graceful stop: the snapshot is old, the journal has everything since
  const again = boot(dir, true);
  assert.ok(again.replayed >= 7);
  assert.deepEqual(plain(again.engine.state), plain(s));
  assert.equal(lastMade(again.engine.state, { def: 'bakery', queue: [] }), null);
});

test('a first-minutes farm of version 1 that lost its power opens: its journal keeps the times it was written under (QA v2 r1 T-4)', async () => {
  const dir = tmpDataDir('v2-first-wheat');
  const f = boot(dir);
  f.engine.system('_join', { pid: 'p1', name: 'Ana' }, {}, { auth: { p1: { tokenHash: 'x'.repeat(64) } } });
  const s = f.engine.state;
  s.farm.inventory = { wheat: 20 };
  s.farm.wallet.coins = 5000;
  s.farm.xp = 200;
  const mill = placeDef(s, 'feed_mill');
  await f.save();
  await f.persist.close?.();
  const plots = idsOf(s, 'plot').slice(0, 2);
  const now = f.clock.now();
  let v = f.engine.v;
  const line = (at, type, args) => ({ v: ++v, now: now + at, pid: 'p1', cid: 'cidaaa', seq: v, type, args, ext: {}, grace: 250, h: 'of-version-1' });
  const lines = [line(1000, 'plant', { ids: plots, crop: 'wheat' }), line(2000, 'craft', { id: mill, recipe: 'chicken_feed' }),
    line(3000, 'craft', { id: mill, recipe: 'chicken_feed' }), line(21_000, 'uproot', { ids: [plots[0]] }), line(62_000, 'cancel', { id: mill, k: 1 })];
  const journal = path.join(dir, 'farm.journal.jsonl');
  fs.writeFileSync(journal, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const g = boot(dir);
  assert.equal(g.replayed, lines.length);
  const { objects } = g.engine.state.farm;
  assert.equal(objects[plots[0]].crop, null);
  assert.ok(objects[plots[1]].crop.readyAt - objects[plots[1]].crop.plantedAt > 30_000, 'the time it had when it was planted');
  assert.deepEqual(objects[mill].queue.map((q) => q.k), [0]);
  assert.deepEqual(validateState(g.engine.state), []);
  // the same two plots under this build: ten seconds, and the line says which rules it was written under
  act(g, 'plant', { id: plots[0], crop: 'wheat' });
  const o = g.engine.state.farm.objects[plots[0]].crop;
  assert.equal(o.readyAt - o.plantedAt, 10_000);
  assert.equal(JSON.parse(fs.readFileSync(journal, 'utf8').trim().split('\n').at(-1)).r, RULES_VERSION);
});
