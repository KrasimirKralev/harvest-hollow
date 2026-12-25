// v2, moments lane: "Bring it all in" (game/bring-in.js): what is ready, the flight's plan, and the run itself on the real
// rules: a full Barn, a partner on the same field, a connection lost halfway, a server that restarts, a level-up on the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coopHarness } from './helpers.js';
import { BRING, createBringIn, eyeAt, offers, planFlight, planReplant, readyNow } from '../public/js/game/bring-in.js';
import { barnCount, barnRoomMax } from '../shared/rules/economy.js';
import { resetGrid } from '../shared/rules/grid.js';
import { levelFromXp, xpForLevel } from '../shared/content/index.js';

/** Two farmers on a farm with `n` ripe wheat plots (and one empty plot that remembers nothing), both stores in step. */
function farm({ n = 40, level = 12, barn = 0, xpShort = null } = {}) {
  const h = coopHarness({ seed: 11 });
  const s = h.state;
  s.farm.xp = xpShort === null ? xpForLevel(level) : xpForLevel(level + 1) - xpShort;
  s.farm.wallet.coins = 5000;
  const now = h.clock.now();
  const proto = Object.values(s.farm.objects).find((o) => o.def === 'plot');
  for (const [id, o] of Object.entries(s.farm.objects)) if (o.def === 'plot') delete s.farm.objects[id];
  for (let i = 0; i <= n; i++) {
    s.farm.objects[`pt${String(i).padStart(3, '0')}`] = { ...structuredClone(proto), x: 20 + (i % 10), z: 20 + Math.floor(i / 10), cycle: 0,
      crop: i === n ? null : { def: 'wheat', plantedAt: now - 9e6, readyAt: now - 1000, by: 'p1', cycle: 0, cut: 0 } };
  }
  if (barn) s.farm.inventory.wheat = barn;
  resetGrid(s);
  for (const c of [h.a, h.b]) { c.store.reset(h.welcome(c)); c.toClient.length = 0; c.toServer.length = 0; }
  return h;
}
const ctxOf = (st) => st.ctx(st.now(), st.seq + 1);
function start(h, c = h.a, o = {}) {
  const r = readyNow(c.store.state, ctxOf(c.store));
  let ended = null;
  const run = createBringIn({ store: c.store, items: r.items, waits: r.waits, from: { x: 32, z: 32 }, onEnd: (t) => { ended = t; }, ...o });
  return { run, r, get ended() { return ended; } };
}
/** Frames of 16 ms until it ends; `each(k)` runs between them. */
function play(h, x, each = () => {}, max = 2000) {
  for (let k = 0; k < max && !x.run.ended; k++) { h.clock.advance?.(16); x.run.frame(16); each(k); }
  assert.ok(x.run.ended, 'it ends');
}

test('ready: ripe plots, never a growing one, a Giant or an empty plot; ripe with no room in the Barn counts as waiting', () => {
  const h = farm({ n: 30 });
  const s = h.a.store.state;
  s.farm.objects.pt000.crop.readyAt = h.clock.now() + 1e6;
  s.farm.objects.pt001.crop.giant = 'pt001';
  let r = readyNow(s, ctxOf(h.a.store));
  assert.equal(r.items.length, 28);
  assert.equal(r.waits, 0);
  s.farm.inventory.wheat = barnRoomMax(s) - 1;
  r = readyNow(s, ctxOf(h.a.store));
  assert.equal(r.items.length, 1, 'one more harvest may go over the edge, as by hand');
  assert.equal(r.waits, 27);
  assert.equal(r.total, 28);
});

test('offered with twenty things and an hour away, not with less', () => {
  assert.equal(offers({ ready: 20, awayMs: 3_600_000 }), true);
  assert.equal(offers({ ready: 19, awayMs: 9e9 }), false);
  assert.equal(offers({ ready: 500, awayMs: 3_599_000 }), false);
});

test('the flight: every thing once, in time, at most nine stops, the field last; the camera is over a thing when it comes in', () => {
  const items = [];
  for (let i = 0; i < 95; i++) items.push({ id: `p${i}`, kind: 'plot', x: 30 + (i % 10), z: 30 + Math.floor(i / 10) });
  for (let i = 0; i < 24; i++) items.push({ id: `t${i}`, kind: 'tree', x: 4 + (i * 7) % 56, z: 4 + ((i * 13) % 56) });
  for (let i = 0; i < 98; i++) items.push({ id: `a${i}`, kind: 'animal', x: 50 + (i % 3) * 4, z: 12 + (i % 4) * 4 });
  const f = planFlight(items, { x: 32, z: 32 });
  assert.equal(new Set(f.items.map((i) => i.id)).size, items.length);
  assert.ok(f.stops.length <= BRING.maxStops, `${f.stops.length} stops`);
  assert.ok(f.items.every((i, k) => i.t >= 0 && i.t <= f.ms && (!k || i.t >= f.items[k - 1].t)));
  assert.equal(f.items.at(-1).kind, 'plot');
  const lastOther = f.items.findLastIndex((i) => i.kind !== 'plot');
  assert.ok(f.items.slice(lastOther + 1).length === 95, 'the field comes in one go');
  const field = f.stops.at(-1);
  assert.deepEqual(eyeAt(f.stops, f.ms, { x: 32, z: 32 }), { x: field.x, z: field.z });
  // no jumps: at 60 frames a second the camera moves less than a tile and a half a frame
  let p = eyeAt(f.stops, 0, { x: 32, z: 32 });
  for (let t = 16; t <= f.ms; t += 16) { const q = eyeAt(f.stops, t, { x: 32, z: 32 }); assert.ok(Math.hypot(q.x - p.x, q.z - p.z) < 1.5, `${t}: ${Math.hypot(q.x - p.x, q.z - p.z)}`); p = q; }
});

test('a run harvests everything in four seconds, at most one act a frame; the tally is what the farm got', () => {
  const h = farm({ n: 60 });
  const x = start(h);
  const xp0 = h.a.store.state.farm.xp;
  let acts = 0;
  let most = 0;
  const act = h.a.store.act.bind(h.a.store);
  h.a.store.act = (...a) => { acts++; most = Math.max(most, a[1].ids?.length ?? 1); return act(...a); };
  let ms = 0;
  play(h, x, () => { ms += 16; h.flush(); });
  assert.ok(ms >= BRING.flightMs && ms < BRING.flightMs + 900, `${ms} ms`);
  assert.ok(most <= BRING.chunk, `${most} in one act`);
  assert.ok(acts >= 10);
  assert.equal(x.ended.plots, 60);
  assert.equal(x.ended.units, h.state.farm.inventory.wheat);
  assert.equal(x.ended.xp, h.state.farm.xp - xp0);
  assert.equal(x.ended.left, 0);
  assert.deepEqual(h.a.store.state.farm, h.state.farm);
});

test('a tap brings the rest in at once', () => {
  const h = farm({ n: 60 });
  const x = start(h);
  let k = 0;
  play(h, x, (i) => { if (i === 30) x.run.skip(); k = i; h.flush(); });
  assert.ok(k < 45, `${k} frames`);
  assert.equal(x.ended.plots, 60);
  assert.equal(x.run.eye(), null);
});

test('a Barn that fills up on the way: the rest stays ripe on the farm and is counted', () => {
  const h = farm({ n: 40 });
  const s = h.state;
  s.farm.inventory.wheat = barnRoomMax(s) - 20;
  h.a.store.reset(h.welcome(h.a));
  const x = start(h);
  play(h, x, () => h.flush());
  const ripe = Object.values(h.state.farm.objects).filter((o) => o.crop).length;
  assert.ok(ripe > 0 && ripe < 40);
  assert.equal(x.ended.plots, 40 - ripe);
  assert.equal(x.ended.left, ripe);
  assert.ok(barnCount(h.state) >= barnRoomMax(h.state));
});

test('a partner on the same field: nothing twice, and the tally keeps only what was mine', () => {
  const h = farm({ n: 40 });
  const x = start(h);
  // the partner harvests the plots from the end; the network is slow: both see the other's acts late
  const mine = Object.keys(h.b.store.state.farm.objects).filter((id) => h.b.store.state.farm.objects[id].crop).sort().reverse();
  play(h, x, (k) => { if (k % 8 === 0 && mine.length) h.b.store.act('harvest', { ids: [mine.shift()] }); if (k % 6 === 0) h.flush(); });
  h.flush();
  const got = x.run.tally().plots;
  const theirs = Object.keys(h.state.players.p2.stats).length ? 40 - got : 0;
  assert.ok(got > 0 && theirs > 0, `${got} + ${theirs}`);
  assert.equal(Object.values(h.state.farm.objects).filter((o) => o.crop).length, 0);
  assert.equal(Object.values(h.state.farm.objects).filter((o) => o.def === 'plot' && o.cycle === 1).length, 40, 'each plot exactly once');
  assert.deepEqual(h.a.store.state.farm, h.state.farm);
});

test('the connection goes halfway and comes back: the farm ends the same as without', () => {
  const clean = farm({ n: 50 });
  const x0 = start(clean);
  play(clean, x0, () => clean.flush());
  const h = farm({ n: 50 });
  const x = start(h);
  let gone = false;
  play(h, x, (k) => {
    if (k === 90) { h.a.store.setOnline(false); gone = true; }
    if (k === 200) {
      // what was on the wire is lost; the welcome brings the server's farm, the store sends its own acts again
      h.a.toServer.length = 0; h.a.toClient.length = 0;
      h.a.store.setOnline(true); h.a.store.reset(h.welcome(h.a)); gone = false;
    }
    if (!gone) h.flush();
  });
  h.flush();
  const plain = (s) => ({ inv: s.farm.inventory, xp: s.farm.xp, coins: s.farm.wallet.coins, cycles: Object.values(s.farm.objects).map((o) => o.cycle ?? 0) });
  assert.deepEqual(plain(h.state), plain(clean.state));
  assert.equal(x.run.tally().plots, 50);
  assert.equal(x.run.tally().offline, false);
});

test('a connection that stays away: the flight ends by itself, says so, and what it did not reach is still ready', () => {
  const h = farm({ n: 50 });
  const x = start(h);
  // the farm is being asked for again (a resync): the store takes no moves
  play(h, x, (k) => { if (k < 60) h.flush(); if (k === 60) h.a.store.resyncing = true; }, 3000);
  assert.equal(x.ended.offline, true);
  assert.ok(x.ended.left > 0 && x.ended.plots > 0);
  assert.equal(x.ended.left + x.ended.plots, 50);
});

test('a level-up on the way finishes what was growing: it comes in too, and nothing twice', () => {
  const h = farm({ n: 40, level: 11, xpShort: 5 });
  const now = h.clock.now();
  for (let i = 30; i < 40; i++) h.state.farm.objects[`pt0${i}`].crop.readyAt = now + 5e6;      // ten plots still grow
  h.a.store.reset(h.welcome(h.a));
  const x = start(h);
  assert.equal(x.run.total, 30);
  play(h, x, () => h.flush());
  assert.equal(x.ended.plots, 40);
  assert.equal(x.ended.level, levelFromXp(h.state.farm.xp));
  assert.ok(Object.values(h.state.farm.objects).filter((o) => o.def === 'plot').every((o) => o.cycle <= 1));
});

test('"the same again": each plot its last crop, an empty one without a memory its neighbour\'s, never more than the coins', () => {
  const h = farm({ n: 20 });
  const x = start(h);
  play(h, x, () => h.flush());
  const st = h.a.store;
  const p = planReplant(st.state, ctxOf(st));
  assert.deepEqual(p.groups.map((g) => [g.crop, g.ids.length]), [['wheat', 21]]);
  assert.equal(p.n, 21);
  assert.equal(p.guessed, 1);
  for (const g of p.groups) assert.ok(st.act('plant', { ids: g.ids, crop: g.crop }).ok);
  assert.equal(Object.values(st.state.farm.objects).reduce((n, o) => n + (o.crop?.paid ?? 0), 0), p.coins, 'the button said the price');
  const poor = farm({ n: 20 });
  for (const o of Object.values(poor.state.farm.objects)) if (o.crop) { o.last = o.crop.def; o.crop = null; }
  poor.state.farm.wallet.coins = Math.floor(p.coins / 21) * 5;
  const q = planReplant(poor.state, ctxOf({ ...st, ctx: (n, sq) => ({ ...st.ctx(n, sq) }), now: () => st.now(), seq: 0 }));
  assert.equal(q.n, 5);
  assert.equal(q.short, 16);
});
