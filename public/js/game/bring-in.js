// "Bring it all in" (v2, moments lane; scope decision 10): what waited on the farm while a farmer was away, collected in one
// flight of four seconds: ripe plots, fruit, animals, workshops, balloon crates. The rules decide everything; this
// module only chooses what to ask next. It asks in small acts, each planned on the farm as it stands at that moment, so
// a partner who picks the same field, a Barn that fills up, a lost connection or a closed tab leaves nothing undone and
// nothing twice: what was not asked for stays where it is, ready.
//
//   readyNow(state, ctx) -> { items: [{ id, kind, x, z }], waits, total }    pure. waits: ready, but the Barn has no room
//   offers({ ready, awayMs }) -> bool                                       20 things and an hour (BRING)
//   planFlight(items, from) -> { stops: [{ x, z, at }], items: [{ ..., t }], ms }   pure; t: when an item is due (0..ms)
//   eyeAt(stops, t) -> { x, z }                                             pure: where the camera looks (Catmull-Rom)
//   createBringIn({ store, items, from, onAct, onEnd }) -> run
//       run.frame(dtMs)     one step of its clock: at most one act; returns { t, done, total, waiting }
//       run.skip()          the rest now, one act a frame
//       run.tally()         { plots, trees, animals, trays, crates, units, prized, xp, coins, level, left, offline }
//       run.eye()           where the camera belongs now, null once skipped
//   planReplant(state, ctx) -> { groups: [{ crop, ids }], n, coins, guessed, short }   "everything the same" (pure)
import { ERR } from '../../../shared/net/protocol.js';
import { CONTENT, defOf, isLive, levelFromXp } from '../../../shared/content/index.js';
import { planHarvest, plantable, seedPrice } from '../../../shared/rules/actions/farming.js';
import { planTrees } from '../../../shared/rules/actions/trees.js';
import { planTend } from '../../../shared/rules/actions/animals.js';
import { planCollect } from '../../../shared/rules/actions/crafting.js';
import { cratesOn } from '../../../shared/rules/actions/crates.js';

export const BRING = Object.freeze({
  minReady: 20, minAwayMs: 3_600_000,     // when the recap offers it
  flightMs: 4000, cell: 11, maxStops: 9,  // a stop is a patch of 11 x 11 tiles
  chunk: 4, hurryChunk: 10,               // things per act: four harvests are a third of a phone's frame
  offlineMs: 12_000,                      // how long the flight waits for a lost connection before it ends early
  answerMs: 1500,                         // and the tally for the server's last answers
});

/** kind -> its action, its planner and the tally's line. The order is the order inside a stop. */
const KINDS = {
  plot: { act: 'harvest', plan: planHarvest, row: 'plots' },
  tree: { act: 'harvestTree', plan: planTrees, row: 'trees' },
  animal: { act: 'collect', plan: (s, a, c) => planTend(s, a, c, 'collect'), row: 'animals' },
  tray: { act: 'collectTray', plan: planCollect, row: 'trays' },
  crate: { act: 'openCrate', plan: null, row: 'crates' },
};

/** What `o` would bring in now ('plot' | 'tree' | 'animal' | 'tray'), or null: nothing ready, or not by hand (a Giant, a Pine). */
function kindOf(o, now) {
  if (o.def === 'plot') return o.crop && o.crop.readyAt <= now && o.crop.giant === undefined ? 'plot' : null;
  if (Array.isArray(o.queue)) return o.queue.some((q) => q.e <= now) || o.ready > 0 ? 'tray' : null;
  if (!Number.isSafeInteger(o.readyAt) || o.readyAt > now) return null;
  if (typeof o.home === 'string') return 'animal';
  return CONTENT.trees.has(o.def) && defOf(o.def).tool !== 'axe' ? 'tree' : null;
}

/** What is ready to come in now, and how many ready things the Barn has no room for. Pure. */
export function readyNow(state, ctx) {
  const objs = state.farm.objects;
  const by = { plot: [], tree: [], animal: [], tray: [], crate: cratesOn(state) };
  for (const id of Object.keys(objs)) { const kind = kindOf(objs[id], ctx.now); if (kind) by[kind].push(id); }
  const items = [];
  let waits = 0;
  for (const [kind, ids] of Object.entries(by)) {
    if (!ids.length) continue;
    const k = KINDS[kind];
    const ok = k.plan ? k.plan(state, { ids }, ctx).ok : ids;
    waits += ids.length - ok.length;                         // ready and refused: only the Barn does that
    for (const id of ok) {
      const o = objs[id];
      const at = kind === 'animal' ? objs[o.home] ?? o : o;
      const [w, d] = defOf(at.def)?.size ?? [1, 1];
      if (Number.isFinite(at.x)) items.push({ id, kind, x: at.x + w / 2, z: at.z + d / 2 });
    }
  }
  return { items, waits, total: items.length + waits };
}

/** Decision 10: twenty things and an hour away. Pure. */
export const offers = ({ ready, awayMs }) => ready >= BRING.minReady && awayMs >= BRING.minAwayMs;

const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * The flight: things in patches of the farm, the patches in a round from `from` (the nearest next), the big field last
 * (the camera ends where "Replant everything the same" is about). Each thing is due while the camera is over it. Pure.
 */
export function planFlight(items, from = { x: 32, z: 32 }, ms = BRING.flightMs) {
  if (!items.length) return { stops: [], items: [], ms: 0 };
  const cells = new Map();
  for (const it of items) {
    // the field keeps to itself: a stop is either plots or everything else
    const key = `${it.kind === 'plot' ? 'f' : 'o'}${Math.floor(it.x / BRING.cell)},${Math.floor(it.z / BRING.cell)}`;
    if (!cells.has(key)) cells.set(key, { field: it.kind === 'plot', items: [] });
    cells.get(key).items.push(it);
  }
  const centre = (c) => { c.x = c.items.reduce((n, i) => n + i.x, 0) / c.items.length; c.z = c.items.reduce((n, i) => n + i.z, 0) / c.items.length; return c; };
  let patches = [...cells.values()].map(centre);
  while (patches.length > BRING.maxStops) {
    const small = patches.reduce((a, b) => (b.items.length < a.items.length ? b : a));
    patches = patches.filter((p) => p !== small);
    const same = patches.filter((p) => p.field === small.field);
    const to = (same.length ? same : patches).reduce((a, b) => (far(b, small) < far(a, small) ? b : a));
    to.items.push(...small.items);
    centre(to);
  }
  const route = [];
  let at = from;
  for (const field of [false, true]) {
    let left = patches.filter((p) => p.field === field);
    while (left.length) {
      const next = left.reduce((a, b) => (far(b, at) < far(a, at) ? b : a));
      left = left.filter((p) => p !== next);
      route.push(next);
      at = next;
    }
  }
  // time: every stop a little, more for the full ones and for a long way there
  const share = route.map((p, i) => 1 + Math.sqrt(p.items.length) + far(p, i ? route[i - 1] : from) / 4);
  const sum = share.reduce((a, b) => a + b, 0);
  const lead = Math.min(450, ms * 0.12);                    // the camera sets out before the first thing moves
  const out = [];
  const stops = [];
  let t = lead;
  route.forEach((p, i) => {
    const len = ((ms - lead) * share[i]) / sum;
    const prev = i ? route[i - 1] : from;
    const dir = { x: p.x - prev.x, z: p.z - prev.z };
    const along = (it) => it.x * dir.x + it.z * dir.z;      // a wave in the direction of the flight
    const list = [...p.items].sort((a, b) => (KINDS[a.kind].act < KINDS[b.kind].act ? -1 : KINDS[a.kind].act > KINDS[b.kind].act ? 1 : along(a) - along(b)));
    list.forEach((it, k) => out.push({ ...it, t: t + (len * k) / list.length }));
    stops.push({ x: p.x, z: p.z, at: t + len / 2 });
    t += len;
  });
  return { stops, items: out, ms };
}

/** Where the camera looks at `t`: a smooth curve through the stops, starting at `from`. Pure. */
export function eyeAt(stops, t, from) {
  if (!stops.length) return null;
  const p = [{ x: from.x, z: from.z, at: 0 }, ...stops];
  if (t >= p.at(-1).at) return { x: p.at(-1).x, z: p.at(-1).z };
  let i = 0;
  while (i < p.length - 2 && t >= p[i + 1].at) i++;
  const [a, b, c, d] = [p[Math.max(0, i - 1)], p[i], p[i + 1], p[Math.min(p.length - 1, i + 2)]];
  let k = Math.min(1, Math.max(0, (t - b.at) / Math.max(1, c.at - b.at)));
  if (i === 0) k = k * k * (2 - k) / 1;                     // sets out gently
  if (i === p.length - 2) k = 1 - (1 - k) ** 2;             // and arrives gently
  const cr = (q0, q1, q2, q3) => 0.5 * (2 * q1 + (q2 - q0) * k + (2 * q0 - 5 * q1 + 4 * q2 - q3) * k * k + (3 * q1 - q0 - 3 * q2 + q3) * k ** 3);
  return { x: cr(a.x, b.x, c.x, d.x), z: cr(a.z, b.z, c.z, d.z) };
}

const ZERO = () => ({ plots: 0, trees: 0, animals: 0, trays: 0, crates: 0, units: 0, prized: 0, xp: 0, coins: 0 });

/** What one act came to: its events, and what the farm's XP and coins grew by (the pay for a mastery star or a level that
 *  came with it too: the tally said 8,106 and the farm got 13,226, QA r1 O-8). Pure. */
export function sumOf(events, row, n, xp, coins = 0) {
  const s = ZERO();
  s[row] = n;
  s.xp = xp;
  s.coins = coins;
  for (const ev of events) {
    if (ev.e === 'harvested' || ev.e === 'picked' || ev.e === 'collected' || ev.e === 'crafted') {
      s.units += (ev.qty ?? 0) + (ev.good ? 1 : 0);
      if (ev.e === 'harvested' && ev.ribbon) s.prized++;
    }
  }
  return s;
}

const addUp = (events, k, only = null) => events.reduce((n, e) => n + (!only || e.e === only ? e[k] ?? 0 : 0), 0);
/** `was` (what this phone forecast of one act, its events in `was.ev`) as the server's events have it: the partner may have
 *  been at some of it a moment before (QA r2 D-5). Pure. */
export function trueSum(was, row, ev) {
  const things = (list) => new Set(list.filter((e) => ['harvested', 'picked', 'collected', 'crafted', 'crateOpened'].includes(e.e)).map((e) => e.id)).size;
  const less = things(was.ev) - things(ev);
  if (!less && addUp(was.ev, 'qty') === addUp(ev, 'qty')) return was;
  const pay = ev.some((e) => e.e === 'mastery') ? was.coins - addUp(was.ev, 'coins', 'sold') : 0;
  return { ...sumOf(ev, row, Math.max(0, was[row] - less), Math.round((was.xp * addUp(ev, 'xp')) / Math.max(1, addUp(was.ev, 'xp'))), addUp(ev, 'coins', 'sold') + pay), row, ev };
}

export function createBringIn({ store, items, from, waits = 0, onAct = () => {}, onEnd = () => {} }) {
  const flight = planFlight(items, from);
  const todo = new Map(flight.items.map((it) => [it.id, it]));
  const total = flight.items.length;
  const seen = new Set(todo.keys());                        // each thing once, whatever ripens again meanwhile
  const sums = new Map();                                   // seq -> what that act came to (a refusal takes it back)
  const level0 = levelFromXp(store.state.farm.xp);
  let t = 0;
  let hurry = false;
  let quiet = 0;                                            // ms the connection has been too long gone
  let offline = false;
  let ended = false;
  let left = waits;
  let more = false;
  let unanswered = 0;
  const offs = [store.on('reject', (r) => { if (!r.local) sums.delete(r.seq); }),
    store.on('lost', ({ actions }) => { for (const a of actions) sums.delete(a.seq); }),
    store.on('delta', (m) => { const was = m.cid === store.cid ? sums.get(m.seq) : null; if (was) sums.set(m.seq, trueSum(was, was.row, m.ev ?? [])); })];
  const ctx = () => store.ctx(store.now(), store.seq + 1);

  /** The next few things that are due, of one kind, in the order of the flight. */
  function due() {
    const list = [];
    const max = hurry || t > flight.ms ? BRING.hurryChunk : BRING.chunk;
    for (const it of todo.values()) {
      if (!hurry && it.t > t) break;
      if (list.length && it.kind !== list[0].kind) { if (hurry) continue; break; }
      list.push(it);
      if (list.length >= (it.kind === 'crate' ? 1 : max)) break;
    }
    return list;
  }

  function act(list) {
    const { act: type, plan, row } = KINDS[list[0].kind];
    const ids = list.map((i) => i.id);
    let ok = ids;
    if (plan) {
      const p = plan(store.state, { ids }, ctx());
      ok = p.ok;
      // the Barn filled up on the way: it stays on the farm, ready. Anything else: a partner was there first
      for (const id of ids) { const o = store.state.farm.objects[id]; if (!ok.includes(id) && o && kindOf(o, store.now())) left++; }
    } else if (!Object.hasOwn(store.state.farm.objects, ids[0])) ok = [];
    if (ok.length) {
      const xp0 = store.state.farm.xp;
      const coins0 = store.state.farm.wallet.coins;
      const res = store.act(type, plan ? { ids: ok } : { id: ok[0] });
      if (!res.ok) return res.code === ERR.OFFLINE || res.code === ERR.RATE || res.code === ERR.NOT_JOINED ? false : void ids.forEach((id) => todo.delete(id));
      sums.set(store.seq, { ...sumOf(res.tx.events, row, ok.length, store.state.farm.xp - xp0, store.state.farm.wallet.coins - coins0), row, ev: res.tx.events });
      onAct({ kind: list[0].kind, n: ok.length, items: list });
    }
    for (const id of ids) todo.delete(id);
    return true;
  }

  function end() {
    if (ended) return;
    ended = true;
    left += todo.size;
    onEnd(tally());
  }

  function tally() {
    const s = ZERO();
    for (const x of sums.values()) for (const k of Object.keys(s)) s[k] += x[k];
    const level = levelFromXp(store.state.farm.xp);
    return { ...s, level: level > level0 ? level : 0, left, offline };
  }

  return {
    ms: flight.ms, total, stops: flight.stops,
    get ended() { return ended; },
    get hurried() { return hurry; },
    skip() { hurry = true; },
    eye: () => (hurry ? null : eyeAt(flight.stops, t, from)),
    tally,
    frame(dt) {
      if (ended) return { t, done: total - todo.size, total, waiting: false };
      const waiting = !store.ready || store.stale || store.pending.length >= 250;
      if (waiting) {
        quiet += dt;
        if (quiet > BRING.offlineMs) { offline = true; end(); }
        return { t, done: total - todo.size, total, waiting: true };
      }
      quiet = 0;
      t += Math.min(dt, 100);
      const list = due();
      if (list.length && act(list) === false) return { t, done: total - todo.size, total, waiting: true };
      if (!todo.size && !more) {
        // a level-up on the way finishes everything that was growing: that comes in too, once
        more = true;
        const late = readyNow(store.state, ctx()).items.filter((i) => !seen.has(i.id));
        late.forEach((it, k) => { seen.add(it.id); todo.set(it.id, { ...it, t: t + (700 * k) / late.length }); });
      }
      // the tally counts what the farm took, so the last answers are waited for (QA r2 D-5)
      if (!todo.size && (hurry || t >= flight.ms) && (!store.pending.some((p) => sums.has(p.seq)) || (unanswered += dt) > BRING.answerMs)) end();
      return { t, done: Math.min(total, seen.size - todo.size), total: Math.max(total, seen.size), waiting: false };
    },
    dispose() { for (const f of offs) f?.(); },
  };
}

/**
 * "Replant everything the same": every empty plot gets the crop that grew there last. A plot without a memory (it stood
 * empty before version 2 learned to remember) takes the crop of its nearest neighbour that has one. What the farm may
 * not plant or cannot pay for stays empty. -> groups by crop, how many plots, what it costs. Pure.
 */
export function planReplant(state, ctx) {
  const objs = state.farm.objects;
  const known = [];
  const empty = [];
  for (const id of Object.keys(objs).sort()) {
    const o = objs[id];
    if (o.def !== 'plot') continue;
    const crop = o.crop ? o.crop.def : o.last;
    const can = crop !== undefined && CONTENT.crops.has(crop) && isLive(CONTENT.crops.get(crop)) && plantable(state, CONTENT.crops.get(crop));
    if (can) known.push({ x: o.x, z: o.z, crop });
    if (!o.crop) empty.push({ id, x: o.x, z: o.z, crop: can ? crop : null });
  }
  const groups = new Map();
  let guessed = 0;
  for (const p of empty) {
    let crop = p.crop;
    if (!crop) {
      if (!known.length) continue;
      crop = known.reduce((a, b) => (far(b, p) < far(a, p) ? b : a)).crop;
      guessed++;
    }
    if (!groups.has(crop)) groups.set(crop, []);
    groups.get(crop).push(p.id);
  }
  const out = { groups: [], n: 0, coins: 0, guessed, short: 0 };
  let purse = state.farm.wallet.coins;
  for (const [crop, ids] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    // a crate's packets first, then coins, as the rules pay (farming.js seedPurse)
    const price = seedPrice(state, CONTENT.crops.get(crop), ctx.pid);
    const packets = Math.min(ids.length, state.farm.seeds[crop] ?? 0);
    const n = Math.min(ids.length, packets + (price > 0 ? Math.floor(purse / price) : ids.length));
    const coins = Math.max(0, n - packets) * price;
    purse -= coins;
    out.short += ids.length - n;
    if (!n) continue;
    out.groups.push({ crop, ids: ids.slice(0, n), coins });
    out.n += n;
    out.coins += coins;
  }
  return out;
}
