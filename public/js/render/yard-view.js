// The yard (version 2, yard lane): the things of the farm that take no tile. They stand in one row just outside the
// fence (yard-layout.js says where): the machines that were bought, the merchant's wagon (level 17), the village project
// on its building site, and during Winter Lights the lantern post, the snowman the two farmers roll, a row of snow
// lanterns and a string of lights along the whole fence. A tap opens the thing's panel; a bubble over it says "ready".
//
// Everything is drawn in the farm's own batches (objects-view.js `statics`, the string lights, the glows, the badges), so
// the yard costs no draw call, no shader and, at rest, no work: off screen its instances are culled like any building.
//
//   createYard({ objects, badges, now, me, changed }) -> yard      a world place of render/index.js
//     yard.setState / sync / update / places / stats                   as every world place
//     yard.onEvent(ev) -> Vector3 | null                               where an event of the yard happens (metres)
//   FOR OTHER LANES (view.yard):
//     yard.spotOf(id) -> { id, x, z (tiles), mx, mz (metres), yaw, key, inside: { x, z }, out: { x, z } } | null
//         id: 'tractor' | 'feedcart' | 'foreman' | 'shaker' | 'wagon' | 'town' | 'lantern' | 'snowman'. Ask when you use
//         it: the row moves when land is bought. It answers for a machine that is not bought yet too. `inside` is the
//         farm's own ground straight across the fence, `out` a step outside the row (to turn in), `yaw` the parked model's.
//     yard.hide(id, on)      the parked copy steps aside while a moment drives its own (its bubble too)
//     yard.ids()             the things that stand there now
//   yardModel(state, now) -> { lights, event, snow, wagon, machines, town }      pure (tested): what stands there
//   townStage(cur, now) -> 0..4                                                  pure (tested): how far the site has grown
import * as THREE from 'three';
import { MACHINES, isLive } from '../../../shared/content/index.js';
import { TILE_M } from '../../../shared/content/config.js';
import { snowCode, eventView } from '../../../shared/rules/event-view.js';
import { wagonDeals, wagonUnlocked } from '../../../shared/rules/wagon-view.js';
import { machineView } from '../../../shared/rules/actions/machines.js';
import { makeCtx } from '../../../shared/rules/index.js';
import { dayOf, localAt } from '../../../shared/rules/coop.js';
import { available } from '../../../shared/rules/economy.js';
import { winterNow } from '../game/yard.js';
import { yardLayout } from './yard-layout.js';
import { boundaryEdges, landTiles } from './ground.js';
import { rewardLandRects } from './world-state.js';
import { box, cyl, gable, flag, merge, modelKey } from './world-kit.js';
import { models } from './models.js';

/** Which panel a tap on a thing opens: the Machine Shed, or the thing's own. */
export const YARD_PANEL = Object.freeze({ lantern: 'event', snowman: 'event', wagon: 'wagon', town: 'town' });
const MACHINE_IDS = MACHINES.map((m) => m.id);

/** How far the building site of the open project has grown: 0 staked out ... 3 all gathered but a little, 4 building. */
export function townStage(cur, now) {
  if (cur.buildAt !== undefined) return 4;
  const need = cur.goods.reduce((n, g) => n + g.qty, 0);
  const got = cur.goods.reduce((n, g) => n + Math.min(g.qty, g.got), 0);
  const p = ((need ? got / need : 0) + (cur.coins ? Math.min(1, cur.paid / cur.coins) : 0)) / 2;
  return p >= 0.7 ? 3 : p >= 0.35 ? 2 : p > 0 ? 1 : 0;
}

export function yardModel(state, now) {
  const ev = state.farm.event;
  const open = Boolean(ev && ev.id === 'winter_lights');
  const machines = {};
  for (const [id, m] of Object.entries(state.farm.machines ?? {})) if (m && m.tier > 0) machines[id] = m.tier;
  const cur = state.farm.town?.cur ?? null;
  return { lights: Boolean(winterNow(state, now)), event: open, snow: open ? ev.snow.n : 0, wagon: wagonUnlocked(state), machines,
    town: cur ? { id: cur.id, stage: townStage(cur, now) } : null };
}

// ---- the building site ----------------------------------------------------------------------------------------------
const WOOD = '#C99257'; const WOOD_D = '#A8733F'; const STONE = '#A9A399'; const WALL = '#EAD9B8';
/** The site at stage 0..3, 5 m wide: staked and roped off, a floor and the first frame, two storeys, the roof's frame. */
export function siteGeometry(stage) {
  const p = [];
  for (const x of [-2.5, 2.5]) for (const z of [-1.6, 1.6]) p.push(cyl(0.05, 0.06, 0.85, 5, WOOD_D, { x, z }));
  for (const z of [-1.6, 1.6]) p.push(box(5, 0.035, 0.035, '#F2E6C9', { y: 0.68, z }));
  for (const x of [-2.5, 2.5]) p.push(box(0.035, 0.035, 3.2, '#F2E6C9', { x, y: 0.68 }));
  // the timber that waits, a stack of bricks and a small flag on a mast
  for (let i = 0; i < 5 - Math.min(3, stage); i++) p.push(box(1.7, 0.18, 0.2, i % 2 ? WOOD : '#B9814A', { x: 1.35, y: Math.floor(i / 2) * 0.19, z: 1.0 + (i % 2) * 0.26 }));
  p.push(box(0.6, 0.42, 0.42, '#C4694D', { x: -1.95, z: 1.1 }), box(0.44, 0.2, 0.38, '#D07F61', { x: -1.95, y: 0.42, z: 1.1 }));
  p.push(cyl(0.035, 0.035, 2.4, 5, WOOD_D, { x: -2.5, z: -1.6 }), flag(0.62, 0.36, '#FFC83D', { x: -2.48, y: 2.36, z: -1.6 }));
  if (stage >= 1) {
    p.push(box(3.6, 0.22, 2.2, STONE, { z: -0.35 }));
    for (const x of [-1.6, 0, 1.6]) for (const z of [-1.3, 0.6]) p.push(box(0.14, stage >= 2 ? 2.3 : 1.25, 0.14, WOOD, { x, y: 0.22, z }));
    p.push(box(3.4, 0.7, 0.1, WALL, { y: 0.22, z: -1.3 }));
  }
  if (stage >= 2) {
    p.push(box(3.4, 1.5, 0.1, WALL, { y: 0.22, z: -1.3 }), box(0.1, 1.5, 1.9, WALL, { x: -1.6, y: 0.22, z: -0.35 }));
    for (const z of [-1.3, 0.6]) p.push(box(3.5, 0.13, 0.13, WOOD, { y: 2.45, z }));
    // the scaffold in front: poles, a walkway, a ladder
    for (const x of [-1.9, 0.1, 2.0]) p.push(cyl(0.05, 0.05, stage >= 3 ? 3.3 : 2.5, 5, WOOD_D, { x, z: 1.15 }));
    p.push(box(4.0, 0.08, 0.5, '#B9814A', { y: 1.45, z: 0.95 }));
    for (const dx of [-0.16, 0.16]) p.push(box(0.05, 1.7, 0.05, WOOD, { x: 1.3 + dx, z: 1.5, rx: -0.2 }));
    for (let k = 0; k < 5; k++) p.push(box(0.32, 0.04, 0.05, WOOD, { x: 1.3, y: 0.25 + k * 0.3, z: 1.44 - k * 0.06 }));
  }
  if (stage >= 3) {
    p.push(box(3.4, 2.1, 0.1, WALL, { y: 0.22, z: -1.3 }), box(0.1, 2.1, 1.9, WALL, { x: 1.6, y: 0.22, z: -0.35 }));
    for (const x of [-1.7, -0.55, 0.6, 1.7]) for (const s of [-1, 1]) p.push(box(0.1, 1.5, 0.1, WOOD, { x, y: 2.5, z: -0.35 + s * 1.0, rx: -s * 0.72 }));
    p.push(box(3.7, 0.12, 0.12, WOOD, { y: 3.6, z: -0.35 }), gable(1.9, 1.05, 2.1, '#C8473A', { x: -0.95, y: 2.55, z: -0.35 }));
  }
  return merge(p);
}

/** The fence's posts as runs for the string lights (string-lights.js): one run a straight side, a sag between posts. */
export function fenceRuns(tiles) {
  const sides = new Map();
  for (const [x0, z0, x1, z1] of boundaryEdges(tiles)) {
    const horiz = z0 === z1;
    const k = `${horiz ? 'h' : 'v'}${horiz ? z0 : x0}`;
    if (!sides.has(k)) sides.set(k, { horiz, f: horiz ? z0 : x0, at: [] });
    sides.get(k).at.push(horiz ? x0 : z0);
  }
  const runs = [];
  for (const { horiz, f, at } of sides.values()) {
    at.sort((a, b) => a - b);
    let run = null; let last = NaN;
    const pt = (t, y) => (horiz ? [t * TILE_M, y, f * TILE_M] : [f * TILE_M, y, t * TILE_M]);
    for (const t of at) {
      if (t !== last + 1) { run = [pt(t, 1.16)]; runs.push(run); }
      run.push(pt(t + 0.5, 0.96), pt(t + 1, 1.16));
      last = t;
    }
  }
  return runs;
}

const ease = (k) => { const c = 1.9; const p = k - 1; return 1 + (c + 1) * p * p * p + c * p * p; };      // out-back
const POP_S = 0.5;
const THINK_MS = 4000;
const idle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 60));

export function createYard({ objects, badges, now, me, changed = () => {} }) {
  const batch = objects.batches.statics;
  const things = new Map();                       // id -> { key, handles: [{ h, m }], spot, box, scale, top, hidden }
  const dress = [];                               // the snow lanterns' handles
  const pops = new Map();                         // id -> { t0 }
  const parked = new Set();                       // ids a moment drives now
  const ready = new Map();                        // id -> badge
  const runs = new Map();                         // machine id -> would a run do anything now
  let state = null;
  let model = null;
  let layout = null;
  let key = '';
  let landKey = '';
  let first = true;
  let clock = 0;
  let nextLook = 0;                               // the next moment the clock alone changes something (midnight, a site done)
  let thinkAt = -Infinity;
  let thinking = false;
  let stale = true;
  let list = null;
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion(); const v = new THREE.Vector3(); const sc = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);
  const compose = (x, z, yaw, s = 1, y = 0) => m4.compose(v.set(x, y, z), q.setFromAxisAngle(Y, yaw), sc.setScalar(s));

  /** The model of a thing: { key, scale }. */
  function modelOf(id) {
    if (id === 'lantern') return { key: 'lantern_post', scale: 1 };
    // before the first ball there is a small heap to start from
    if (id === 'snowman') return { key: `snowman_${Math.max(1, model.snow)}`, scale: model.snow ? 1.15 : 0.6 };
    if (id === 'wagon') return { key: 'wagon_merchant', scale: 1 };
    if (id === 'town') {
      const { id: pid, stage } = model.town;
      if (stage === 4) {
        const own = `town:construction:${pid}`;
        if (models.has(own)) return { key: own, scale: 0.4 };
        if (models.has('town:construction')) return { key: 'town:construction', scale: 0.8 };
      }
      return { key: modelKey(batch, `hh-yard-site-${Math.min(3, stage)}`, () => siteGeometry(Math.min(3, stage))).key, scale: 0.92, site: true };
    }
    return { key: `machine_${id}`, scale: 1 };
  }

  const wanted = () => [...(model.event ? ['lantern', 'snowman'] : []), ...(model.wagon ? ['wagon'] : []), ...Object.keys(model.machines), ...(model.town ? ['town'] : [])]
    .filter((id) => layout.spots[id]);

  function drop(id) {
    const o = things.get(id);
    if (!o) return;
    for (const p of o.parts) batch.remove(p.h);
    things.delete(id);
    pops.delete(id);
    badges.set(`yard:${id}`, null);
  }

  function put(id) {
    const s = layout.spots[id];
    const { key: k, scale, site } = modelOf(id);
    drop(id);
    const x = s.x * TILE_M; const z = s.z * TILE_M;
    // a hand's breadth out of line, so the row looks parked, not stamped
    const yaw = s.yaw + (id === 'town' ? 0 : id === 'snowman' ? 0.35 : ((id.length * 37) % 9 - 4) * 0.022);
    const parts = [];
    const add = (pk, px, py, pz) => {
      const c = Math.cos(yaw); const n = Math.sin(yaw);
      const wx = x + (px * c + pz * n) * scale; const wz = z + (-px * n + pz * c) * scale;
      compose(wx, wz, yaw, scale, py * scale);
      parts.push({ h: batch.add(pk, m4), m: m4.clone() });
    };
    add(k, 0, 0, 0);
    if (!site) for (const pk of models.info(k)?.parts ?? []) { const [px, py, pz] = models.info(pk)?.pivot ?? [0, 0, 0]; add(pk, px, py, pz); }
    if (parked.has(id)) for (const p of parts) batch.setVisible(p.h, false);
    const b = models.boundsOf(k);
    const top = (site ? [1.9, 2.4, 2.9, 4.0][Math.min(3, model.town.stage)] : b ? b.max.y : 2) * scale;
    const half = Math.max(1, (s.w * TILE_M) / 2); const deep = 1.15;
    const [hx, hz] = layout.side.horiz ? [half, deep] : [deep, half];
    things.set(id, { key: k, parts, spot: s, x, z, yaw, scale, top, hidden: parked.has(id),
      box: new THREE.Box3(new THREE.Vector3(x - hx, 0, z - hz), new THREE.Vector3(x + hx, top + 1.3, z + hz)) });
  }

  function lightUp() {
    // the lights that belong to things standing here: halos and pools at night, the real lamps, the string on the fence
    const glow = []; const lamps = [];
    const warm = new THREE.Color('#FFD9A0');
    const lamp = (x, y, z, size, pool) => {
      glow.push({ pos: new THREE.Vector3(x, y, z), size, color: warm, billboard: true }, { pos: new THREE.Vector3(x, 0.05, z), size: pool, color: warm, billboard: false });
    };
    for (const o of things.values()) {
      const c = Math.cos(o.yaw); const n = Math.sin(o.yaw);
      for (const [ax, ay, az] of models.info(o.key)?.anchors?.lamps ?? []) {
        const x = o.x + (ax * c + az * n) * o.scale; const z = o.z + (-ax * n + az * c) * o.scale;
        lamp(x, ay * o.scale, z, 1.5, 4.2);
        lamps.push({ x, y: ay * o.scale, z });
      }
    }
    if (model.lights) for (const l of layout.lanterns) lamp(l.x * TILE_M, 0.75, l.z * TILE_M, 1.1, 2.8);
    objects.yardLights({ glow, lamps, runs: model.lights ? fenceRuns(landTiles(state.farm.expansions ?? [], undefined, rewardLandRects(state))) : [] });
  }

  function apply(t) {
    if (!state) return;
    model = yardModel(state, t);
    layout = yardLayout(state);
    // what the clock alone changes: midnight (the festival, the wagon's deal), the village's builders
    const cur = state.farm.town?.cur;
    nextLook = Math.min(localAt(state.meta.tz, dayOf(state, t) + 1, 0), cur && cur.buildAt > t ? cur.buildAt : Infinity);
    const k = JSON.stringify([layout.key, model, models.epoch]);
    if (k !== key) {
      key = k;
      const moved = landKey !== `${layout.key}|${models.epoch}|${model.lights}`;
      landKey = `${layout.key}|${models.epoch}|${model.lights}`;
      if (moved) {
        for (const h of dress.splice(0)) batch.remove(h);
        for (const id of [...things.keys()]) drop(id);
        if (model.lights) for (const [i, l] of layout.lanterns.entries()) { compose(l.x * TILE_M, l.z * TILE_M, i * 1.7, 0.92); dress.push(batch.add('decor:snow_lantern', m4)); }
      }
      const want = wanted();
      for (const id of [...things.keys()]) if (!want.includes(id)) drop(id);
      for (const id of want) {
        const o = things.get(id);
        const m = modelOf(id);
        if (o && o.key === m.key && o.scale === m.scale) continue;
        put(id);
        if (!first && !moved && !parked.has(id)) pops.set(id, { t0: clock });
      }
      lightUp();
      list = null;
      first = false;
      changed();
    }
    stale = true;
    signs(t);
  }

  /** The bubbles: what is ready now, and only that (a bubble never says "you missed something"). */
  function signs(t) {
    if (!state || !things.size) return;
    const pid = me();
    const say = (id, icon, style = 'ready') => {
      const o = things.get(id);
      if (!o) return;
      const on = icon !== null && !o.hidden;
      const sig = on ? `${icon}|${style}|${o.x},${o.z},${o.top}` : '';
      if (ready.get(id) === sig) return;
      ready.set(id, sig);
      badges.set(`yard:${id}`, on ? { icon, style, pos: v.set(o.x, o.top + 0.75, o.z).clone() } : null);
    };
    for (const id of [...ready.keys()]) if (!things.has(id)) ready.delete(id);
    if (model.event) {
      const ev = eventView(state, t);
      say('lantern', ev && ev.claimable > 0 ? 'gift_box' : null, 'full');
      say('snowman', snowCode(state, pid, t) === null ? 'snowman_1' : null);
    }
    if (model.wagon) {
      const deal = wagonDeals(state, t)[0];
      say('wagon', deal && !deal.got[pid] && wagonSeen() !== deal.day ? 'wagon_merchant' : null);
    }
    if (model.town) {
      const cur = state.farm.town.cur;
      const have = cur.buildAt === undefined && cur.goods.some((g) => g.got < g.qty && available(state, g.item) > 0);
      say('town', have ? 'hammer' : null);
    }
    for (const id of MACHINE_IDS) say(id, runs.get(id) ? `machine_${id}` : null);
  }

  let seenDay = null;                             // the farm day whose deal this farmer has looked at (panels/wagon.js)
  const seenKey = () => `hh.wagon.${me()}`;
  function wagonSeen() {
    if (seenDay === null) { try { seenDay = Number(JSON.parse(localStorage.getItem(seenKey()) ?? '-1')); } catch { seenDay = -1; } }
    return seenDay;
  }

  /** Would a run of each machine do something now? One machine per idle slice, at most every few seconds. */
  function think() {
    if (thinking || !stale) return;
    const ids = Object.keys(model.machines).filter((id) => MACHINES.some((m) => m.id === id && isLive(m)));
    stale = false;
    if (!ids.length) return;
    thinking = true;
    const step = () => {
      const id = ids.shift();
      if (id === undefined || !state) { thinking = false; signs(now()); changed(); return; }
      try {
        const view = machineView(state, id, makeCtx(state, { now: now(), pid: me(), cid: 'yard', seq: 0, grace: 0 }));
        runs.set(id, Boolean(view.run && !view.run.code));
      } catch (err) { console.warn(`yard: ${id}`, err); runs.set(id, false); }
      idle(step);
    };
    idle(step);
  }

  const TOPICS = ['*', 'event', 'wagon', 'machines', 'town', 'xp', 'expansions', 'restore', 'inventory', 'meta'];
  const api = {
    setState(s, t) { state = s; seenDay = null; apply(t); },
    sync(ids, topics, s, t) {
      state = s;
      stale = true;
      if (TOPICS.some((x) => topics.has(x)) || layoutTouched(ids)) apply(t);
    },
    update(dt, t) {
      clock += dt;
      if (!state) return 0;
      if (t >= nextLook) apply(t);
      if (stale && clock - thinkAt > THINK_MS / 1000) { thinkAt = clock; think(); }
      if (!pops.size) return 0;
      for (const [id, a] of pops) {
        const o = things.get(id);
        const k = Math.min(1, (clock - a.t0) / POP_S);
        if (!o) { pops.delete(id); continue; }
        for (const p of o.parts) {
          if (k >= 1) { batch.setMatrix(p.h, p.m); continue; }
          // grows from its own foot: scale about the thing's place on the ground
          const s = Math.max(0.05, ease(k));
          m4.makeTranslation(o.x, 0, o.z).scale(sc.setScalar(s)).multiply(new THREE.Matrix4().makeTranslation(-o.x, 0, -o.z)).multiply(p.m);
          (batch.setMatrixOwn ?? batch.setMatrix)(p.h, m4);
        }
        if (k >= 1) pops.delete(id);
      }
      changed();
      return 2;
    },
    /** Where an event of the yard happens (metres), or null when it is not one of ours. */
    onEvent(ev) {
      const at = { snowBall: 'snowman', eventPrize: 'lantern', eventStep: 'lantern', eventOpened: 'lantern', wagonBought: 'wagon',
        townFunded: 'town', townGiven: 'town' }[ev?.e] ?? (ev?.e === 'machineBought' ? ev.id : null);
      const o = at ? things.get(at) : null;
      return o ? new THREE.Vector3(o.x, 0, o.z) : null;
    },
    places() {
      return list ?? (list = [...things].map(([id, o]) => ({ place: YARD_PANEL[id] ?? 'shed', args: YARD_PANEL[id] ? {} : { machine: id }, box: o.box, live: true, yard: id })));
    },
    ids: () => [...things.keys()],
    spotOf(id) {
      if (!state) return null;
      const s = yardLayout(state).spots[id];
      if (!s) return null;
      return { id, x: s.x, z: s.z, mx: s.x * TILE_M, mz: s.z * TILE_M, yaw: things.get(id)?.yaw ?? s.yaw,
        key: things.get(id)?.key ?? (MACHINE_IDS.includes(id) ? `machine_${id}` : null), inside: { ...s.inside }, out: { ...s.out } };
    },
    /** A thing grows out of the ground once more, for eyes that were on a sheet when it came ("Show me", QA r3 T3-8). */
    pop(id, wait = 0.45) { if (things.has(id) && !parked.has(id)) { pops.set(id, { t0: clock + wait }); changed(); } },
    hide(id, on) {
      if (on) parked.add(id); else parked.delete(id);
      const o = things.get(id);
      if (!o || o.hidden === Boolean(on)) return;
      o.hidden = Boolean(on);
      for (const p of o.parts) batch.setVisible(p.h, !on);
      signs(now());
      changed();
    },
    /** The farmer looked at the wagon today: its bubble rests until the next deal. */
    seenWagon(day) { seenDay = day; try { localStorage.setItem(seenKey(), JSON.stringify(day)); } catch { /* private mode */ } if (state) signs(now()); changed(); },
    keepOut: () => (state ? yardLayout(state).keepOut : []),
    stats: () => ({ things: [...things.keys()], lanterns: dress.length, ready: [...ready].filter(([, s]) => s).map(([id]) => id), side: layout?.side ?? null }),
  };
  /** A farmhouse that was carried somewhere else moves the first view, and the yard with it. */
  function layoutTouched(ids) {
    if (!ids || !state) return false;
    for (const id of ids) if (state.farm.objects[id]?.def === 'farmhouse') return true;
    return false;
  }
  return api;
}
