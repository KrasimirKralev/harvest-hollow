// The machines at work (v2, moments lane): the tractor drives over the plots it does, the feed cart from home to home, the
// foreman's bench from workshop to workshop, the shaker from tree to tree. The rules did the work in the instant of the tap;
// a plot, a pen or a tree only changes its look when the machine is there (render/stage.js holds). Nothing waits for it:
// every tap works all the way through, and what a finger touches shows its real look at once.
// Loaded when the farm owns a machine. No machine drives with reduced motion, inside the farmhouse, or before its model is
// here: the results show at once then.
//   createMachinesView({ layer, fx, stage, state(), spotOf(id), park(id, on), play(ev, meta), look(stops, next) }) ->
//     { run(act, t) -> true when the machine shows it, update(dt, t) -> 0 | 2, preload(ids), busy, stats() }
import * as THREE from 'three';
import { TILE_M } from '../../../shared/content/config.js';
import { defOf } from '../../../shared/content/index.js';
import { objFootprint } from '../../../shared/rules/grid.js';
import { models } from './models.js';
import { route, walkGrid } from '../game/path.js';
import { groupRun, planMachine, rounded } from '../game/machine-run.js';
import { t as tr, tn } from '../i18n/index.js';

const keyOf = (id) => `machine_${id}`;
/** The end of the market road (tiles): where a machine comes from when the farm has no yard for it. */
const ROAD_END = { x: 17.5, z: 35.5 };
/** Metres a second the machine turns round at (radians a second of its nose). */
const TURN = 11;
/** The view is asked to go along this often (ms). */
const LOOK_MS = 350;
/** The words over a machine that is done stay this long (ms). */
const WORDS_MS = 1500;
const SHADOW = { tractor: [3.4, 2.1], feedcart: [2.6, 1.7], foreman: [2.9, 2], shaker: [2.2, 1.8] };

export function createMachinesView({ layer, fx, stage, state, spotOf, park, play, look = () => {} }) {
  const pool = new Map();                         // id -> { group, parts, radius }
  const runs = new Map();                         // id -> the run on its way
  const asked = new Set();
  let shadowMat = null;
  let said = 0;                                   // when the last words are gone
  globalThis.addEventListener?.('pointerdown', () => { for (const r of runs.values()) r.ahead = null; }, { capture: true, passive: true });

  function shadow([w, d]) {
    if (!shadowMat) {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 6, 32, 32, 31);
      gr.addColorStop(0, 'rgba(30,22,40,.42)'); gr.addColorStop(0.6, 'rgba(30,22,40,.26)'); gr.addColorStop(1, 'rgba(30,22,40,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
      shadowMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), shadowMat);
    m.position.y = 0.07; m.renderOrder = 1;
    return m;
  }

  function body(id) {
    let b = pool.get(id);
    if (b) return b;
    const c = models.isReady(keyOf(id)) ? models.clone(keyOf(id)) : null;
    if (!c) return null;
    const group = new THREE.Group();
    const tilt = new THREE.Group();
    tilt.add(c.object);
    group.add(tilt, shadow(SHADOW[id] ?? [2.4, 1.8]));
    const parts = { wheels: [], cogs: [], arm: null };
    c.object.traverse((o) => {
      if (/^wheel/.test(o.name)) parts.wheels.push([o, models.info(`${keyOf(id)}:${o.name}`)?.radius ?? 0.35]);
      else if (/^cog/.test(o.name)) parts.cogs.push(o);
      else if (o.name === 'arm') parts.arm = o;
    });
    group.visible = false;
    layer.add(group);
    b = { group, tilt, parts, exhaust: models.info(keyOf(id))?.anchors?.exhaust ?? null };
    pool.set(id, b);
    return b;
  }

  /** The centre and half sizes of an object, tiles. */
  function placeOf(id) {
    const o = state().farm.objects[id];
    const d = o ? defOf(o.def) : null;
    if (!d || !Number.isFinite(o.x)) return null;
    const [w, h] = objFootprint(o, d);
    return { x: o.x + w / 2, z: o.z + h / 2, hx: w / 2, hz: h / 2 };
  }

  function run(act, t) {
    const { id } = act.head;
    const b = body(id);
    if (!b) { preload([id]); return false; }
    const { groups, rest } = groupRun(act.items, state().farm.objects, placeOf);
    if (!groups.length) return false;
    for (const g of groups) Object.assign(g, placeOf(g.id));
    const spot = spotOf(id);
    const before = runs.get(id);
    const from = before ? { ...before.pos } : spot ? { x: spot.x, z: spot.z } : ROAD_END;
    // out over the fence line onto the farm's own ground; called again on its way it turns round where it is, and still
    // parks where it belongs
    const ground = walkGrid(state());
    const free = (x, z) => ground.cost[Math.floor(z) * ground.n + Math.floor(x)] > 0;
    const plan = planMachine({ id, groups, from, free, via: spot && !before ? [spot.inside] : [], park: before?.home ?? from });
    const local = act.local !== false && act.meta.local !== false;
    // what shows together plays together: the three plots abreast of the tractor are one harvest
    const same = new Map();
    for (const [g, ms] of plan.at) {
      for (const x of g.ids) stage.hold(x, t + ms);
      const k = Math.round(ms / 40);
      const list = same.get(k) ?? [];
      list.push(g); same.set(k, list);
    }
    for (const list of same.values()) {
      const ms = plan.at.find(([g]) => g === list[0])[1];
      stage.at(t + ms, () => { play(list.flatMap((g) => g.items), act); reach(id); });
    }
    for (const ms of plan.waves) stage.at(t + ms, () => fx.fieldWave());
    stage.at(t + plan.end, () => {
      fx.setFew(false);
      for (const [ev, meta] of rest) play([[ev, meta]], act);
      if (local) say(act.head, plan.at.reduce((a, b) => (b[1] >= a[1] ? b : a))[0]);
    });
    fx.setFew(true);
    fx.preload([...new Set(act.items.map(([ev]) => ev.item ?? ev.product).filter(Boolean))]);
    runs.set(id, { id, t0: t, legs: plan.legs, i: 0, total: plan.total, end: plan.end, leave: plan.leave, pos: { ...from }, home: before?.home ?? from, yaw: before?.yaw ?? spot?.yaw ?? 0, b, dust: 0, spot,
      // the stops still to come, in the order it gets there, while the view goes along (a finger on the glass takes it back)
      ahead: local ? plan.at.map(([g, ms]) => ({ x: g.x, z: g.z, ms })).sort((p, q) => p.ms - q.ms) : null, lookAt: 0 });
    said = Math.max(said, t + plan.end + WORDS_MS);
    if (spot) park(id, true);
    b.group.visible = true;
    return true;
  }

  /** The words over the last place it did (it stands behind a workshop, or drives off by then). */
  function say(head, pos) {
    const n = head.n ?? 0;
    const text = head.id === 'tractor' ? tn('v2-moments.run.plots', n)
      : head.id === 'shaker' ? tn('v2-moments.run.trees', n)
        : head.id === 'foreman' ? tn('v2-moments.run.workshops', n) : tr('v2-moments.run.homes', { collected: head.collected ?? 0, fed: head.fed ?? 0 });
    fx.float(new THREE.Vector3(pos.x * TILE_M, 1.6, pos.z * TILE_M), text, { color: '#FFE27A', size: 1.35, life: WORDS_MS });
  }

  /** It is there: a small jolt, the shaker's arm and the bench's cogs with it. */
  function reach(id) {
    const r = runs.get(id);
    if (r) r.hit = 1;
  }

  /** The way of one leg, metres along it: straight, or round the buildings (asked once, one leg a frame). */
  function wayOf(leg) {
    if (leg.way) return leg.way;
    let pts = [leg.from, leg.to];
    if (leg.find) {
      const w = route(state(), leg.from, leg.to);
      if (w && w.points.length) pts = [leg.from, ...w.points, ...(w.reached ? [] : [leg.to])];
    }
    pts = rounded(pts);
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    leg.way = { pts, len, total: len.at(-1) };
    return leg.way;
  }

  function along(way, s) {
    let i = 1;
    while (i < way.len.length - 1 && way.len[i] < s) i++;
    const a = way.pts[i - 1]; const c = way.pts[i];
    const seg = way.len[i] - way.len[i - 1];
    const k = seg > 1e-6 ? Math.min(1, Math.max(0, (s - way.len[i - 1]) / seg)) : 1;
    return { x: a.x + (c.x - a.x) * k, z: a.z + (c.z - a.z) * k };
  }

  function step(r, dt, t) {
    const ms = t - r.t0;
    const { b } = r;
    if (ms >= r.total) {
      runs.delete(r.id);
      b.group.visible = false;
      if (r.spot) park(r.id, false);
      return;
    }
    if (r.ahead && ms >= r.lookAt) {
      r.lookAt = ms + LOOK_MS;
      while (r.ahead.length > 1 && r.ahead[0].ms < ms) r.ahead.shift();
      look(r.ahead, r.ahead[0]);
    }
    while (r.i < r.legs.length - 1 && ms >= r.legs[r.i + 1].t0) r.i++;
    const leg = r.legs[r.i];
    // the way after this one is looked up ahead, one a frame
    const next = r.legs[r.i + 1];
    if (leg.way && next && !next.way) wayOf(next);
    const way = wayOf(leg);
    let k = Math.min(1, Math.max(0, (ms - leg.t0) / Math.max(1, leg.t1 - leg.t0)));
    if (leg.find) k = k * k * (3 - 2 * k);
    const p = along(way, k * way.total);
    const dx = p.x - r.pos.x; const dz = p.z - r.pos.z;
    const d = Math.hypot(dx, dz) * TILE_M;
    r.pos = p;
    if (d > 0.002) {
      const want = Math.atan2(-dz, dx);
      let turn = want - r.yaw;
      turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI;
      r.yaw += turn * Math.min(1, dt * TURN);
    }
    const speed = d / Math.max(dt, 1e-3);
    r.run = (r.run ?? 0) + d;
    r.hit = Math.max(0, (r.hit ?? 0) - dt * 3.2);
    if (r.hit < 0.1 && ms > r.end && ms < r.leave - 300) r.hit = 0.7;      // it stays a little longer: still at work
    b.group.position.set(p.x * TILE_M, 0, p.z * TILE_M);
    b.group.rotation.y = r.yaw;
    // it comes out of the ground's edge and goes back there softly when it has no place to stand
    const edge = r.spot ? 1 : Math.min(1, ms / 180, (r.total - ms) / 220);
    b.group.scale.setScalar(Math.max(0.001, edge));
    b.tilt.position.y = Math.abs(Math.sin(r.run * 1.7)) * Math.min(0.07, speed * 0.006) + r.hit * 0.05;
    b.tilt.rotation.z = Math.sin(r.run * 1.7) * Math.min(0.025, speed * 0.002);
    for (const [w, radius] of b.parts.wheels) w.rotation.z -= Math.min(1.1, d / radius);
    for (const c of b.parts.cogs) c.rotation.z += dt * (3 + r.hit * 9);
    if (b.parts.arm) b.parts.arm.rotation.z = Math.sin(t * 0.045) * 0.16 * r.hit;
    r.dust += d;
    if (r.dust > 1.5) {
      r.dust = 0;
      const back = new THREE.Vector3(p.x * TILE_M - Math.cos(r.yaw) * 1.1, 0.12, p.z * TILE_M + Math.sin(r.yaw) * 1.1);
      fx.burst('dust', back, { n: 2, color: '#D9C2A0', speed: 0.5, up: 0.7, size: 0.5, sizeEnd: 1.15, grav: -0.02, life: 0.75, spread: 0.45, alpha: 0.5 });
      if (b.exhaust && r.id === 'tractor') {
        const [ex, ey, ez] = b.exhaust; const co = Math.cos(r.yaw); const si = Math.sin(r.yaw);
        fx.burst('dust', new THREE.Vector3(p.x * TILE_M + ex * co + ez * si, 0, p.z * TILE_M - ex * si + ez * co), { n: 1, color: '#EFEAE0', speed: 0.15, up: 1.2, size: 0.3, sizeEnd: 0.75, grav: -0.05, life: 0.8, spread: 0.05, y: ey, alpha: 0.55 });
      }
    }
  }

  function preload(ids) {
    const want = ids.filter((id) => !asked.has(id) && models.info(keyOf(id)));
    if (!want.length) return Promise.resolve();
    for (const id of want) asked.add(id);
    return models.ready(want.map(keyOf)).then(() => { for (const id of want) body(id); }, () => { for (const id of want) asked.delete(id); });
  }

  return {
    run,
    preload,
    update(dt, t) {
      if (!runs.size) return 0;
      for (const r of [...runs.values()]) step(r, dt, t);
      return 2;
    },
    get busy() { return performance.now() < said; },
    stats: () => ({ running: [...runs.keys()], ready: [...pool.keys()] }),
  };
}
