// Where a machine drives and when it reaches what (v2, moments lane). The rules did the work already; this is the plan of
// the show: which plot, home, tree or workshop changes at which moment. Pure (test/v2-moments.machines.test.js); drawn by
// render/machines-view.js. Lengths in tiles, times in ms from the start of the run.
import { MACHINE_LEAD_MS, machineWorkMs } from './combo.js';

/** How wide the tractor works: three rows of plots at once, five on a field of more than FIELD_BIG plots. */
export const FIELD_BIG = 48;
/** Ms of the way home, when nothing waits for the machine any more. */
export const HOME_MS = 1300;
/** A machine with only a place or two to visit goes on working at the last one until it was out there for about this long:
 *  the foreman's bench at one workshop came and went in a second (QA S-11). The run's results do not wait for that. */
export const STAY_MS = 1300;

/**
 * The run's events by the thing they happen to: { groups: [{ id, x, z, ids: [held ids], items }], rest: [[ev, meta]] }.
 * An animal's deeds belong to its home, `rest` has no place (a level, a request). placeOf(id) -> { x, z } tiles | null.
 */
export function groupRun(items, objects, placeOf) {
  const groups = new Map();
  const rest = [];
  for (const it of items) {
    const id = it[0].id;
    const o = typeof id === 'string' && Object.hasOwn(objects, id) ? objects[id] : null;
    const at = o ? (typeof o.home === 'string' ? o.home : id) : null;
    let g = at === null ? null : groups.get(at);
    if (at !== null && !g) {
      const p = placeOf(at);
      if (p) groups.set(at, g = { id: at, x: p.x, z: p.z, ids: new Set(), items: [] });
    }
    if (!g) { rest.push(it); continue; }
    g.ids.add(id);
    g.items.push(it);
  }
  return { groups: [...groups.values()], rest };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Plots that touch are one field: [[plot]], the field nearest to `from` first, then the nearest to that one. */
export function fieldsOf(plots, from) {
  const left = new Map(plots.map((p) => [`${Math.round(p.x)},${Math.round(p.z)}`, p]));
  const fields = [];
  while (left.size) {
    const [k0, p0] = left.entries().next().value;
    left.delete(k0);
    const f = [p0];
    for (let i = 0; i < f.length; i++) {
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
        const k = `${Math.round(f[i].x) + dx},${Math.round(f[i].z) + dz}`;
        const q = left.get(k);
        if (q) { left.delete(k); f.push(q); }
      }
    }
    fields.push(f);
  }
  const out = [];
  let at = from;
  while (fields.length) {
    let best = 0; let bestD = Infinity;
    fields.forEach((f, i) => { const d = Math.min(...f.map((p) => dist(p, at))); if (d < bestD) { bestD = d; best = i; } });
    const [f] = fields.splice(best, 1);
    out.push(f);
    at = f.at(-1);
  }
  return out;
}

/** The passes over one field: [{ a, b, plots: [[plot, along 0..1]] }], back and forth along its longer side. */
export function passes(field, from, width) {
  const xs = field.map((p) => p.x); const zs = field.map((p) => p.z);
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  const alongX = box.x1 - box.x0 >= box.z1 - box.z0;
  const u = alongX ? 'x' : 'z'; const v = alongX ? 'z' : 'x';
  const v0 = box[`${v}0`]; const rows = Math.round(box[`${v}1`] - v0) + 1;
  const n = Math.ceil(rows / width);
  const off = v0 - 0.5 - (n * width - rows) / 2;
  const lanes = Array.from({ length: n }, () => []);
  for (const p of field) lanes[Math.min(n - 1, Math.max(0, Math.floor((p[v] - off) / width)))].push(p);
  if (Math.abs(from[v] - box[`${v}1`]) < Math.abs(from[v] - v0)) lanes.reverse();
  const out = [];
  let at = from;
  for (const lane of lanes) {
    if (!lane.length) continue;
    const lo = Math.min(...lane.map((p) => p[u])) - 0.7; const hi = Math.max(...lane.map((p) => p[u])) + 0.7;
    const mid = lane.reduce((s, p) => s + p[v], 0) / lane.length;
    const fwd = Math.abs(at[u] - lo) <= Math.abs(at[u] - hi);
    const pt = (q) => (alongX ? { x: q, z: mid } : { x: mid, z: q });
    const a = pt(fwd ? lo : hi); const b = pt(fwd ? hi : lo);
    out.push({ a, b, plots: lane.map((p) => [p, (fwd ? p[u] - lo : hi - p[u]) / (hi - lo)]).sort((x, y) => x[1] - y[1]) });
    at = b;
  }
  return out;
}

/** The order to visit places in: always the nearest one next. */
export function visitOrder(places, from) {
  const left = [...places]; const out = [];
  let at = from;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (dist(left[i], at) < dist(left[best], at)) best = i;
    [at] = left.splice(best, 1);
    out.push(at);
  }
  return out;
}

/** Where a machine stops at a place: outside its footprint (half sizes hx, hz), on the side it comes from. */
export function besideOf(p, from, gap = 1.1) {
  const dx = from.x - p.x; const dz = from.z - p.z;
  const hx = (p.hx ?? 0.5) + gap; const hz = (p.hz ?? 0.5) + gap;
  const k = Math.min(hx / Math.max(1e-6, Math.abs(dx)), hz / Math.max(1e-6, Math.abs(dz)));
  return k >= 1 && dist(p, from) < Math.max(hx, hz) ? { x: from.x, z: from.z } : { x: p.x + dx * k, z: p.z + dz * k };
}

/**
 * Where a machine stops at a place so that the farmer sees it: on one of the two sides that face the camera (+x, +z), the
 * nearer one with room (`free(x, z)`: may one stand there?); else on the side it comes from.
 */
export function stopAt(p, from, free = null, gap = 1.1) {
  if (free) {
    const front = [{ x: p.x, z: p.z + (p.hz ?? 0.5) + gap }, { x: p.x + (p.hx ?? 0.5) + gap, z: p.z }].filter((q) => free(q.x, q.z));
    if (front.length) return front.length > 1 && dist(front[1], from) < dist(front[0], from) ? front[1] : front[0];
  }
  return besideOf(p, from, gap);
}

/**
 * The whole run: { legs, at: [[group, ms]], waves: [ms: a field is done], end: the work is done, leave: it drives home, total }.
 *   legs: [{ from, to, t0, t1, find }] one after another; find = ask the walking routes for the way round the buildings
 *   free(x, z): may it stop there (see stopAt); from: where it stands (tiles); via: what it drives through first and on the way home; park: where it ends
 */
export function planMachine({ id, groups, from, via = [], park = from, free = null }) {
  const n = groups.length;
  const work = machineWorkMs(id, n);
  const legs = []; const at = []; const waves = [];
  let pos = from; let t = 0;
  const go = (to, ms, extra) => { if (dist(pos, to) < 0.01 && !extra) { t += ms; return; } legs.push({ from: pos, to, t0: t, t1: t + ms, find: false, ...extra }); pos = to; t += ms; };
  // out of its place, then to the first target, by the length of each part
  const lead = (first) => {
    const way = [...via, first];
    let len = 0; let p = pos;
    for (const q of way) { len += dist(p, q); p = q; }
    way.forEach((q, i) => go(q, MACHINE_LEAD_MS * (len ? dist(pos, q) / len : 0), { find: i === way.length - 1 }));
    t = MACHINE_LEAD_MS;
    if (legs.length) legs.at(-1).t1 = t;
  };
  if (id === 'tractor') {
    const width = n > FIELD_BIG ? 5 : 3;
    const runs = [];
    let p = via.at(-1) ?? from;
    for (const f of fieldsOf(groups, p)) { for (const r of passes(f, p, width)) runs.push(r); runs.at(-1).last = f.length; p = runs.at(-1).b; }
    // the way between two passes counts for a third: it hurries
    let len = 0;
    runs.forEach((r, i) => { r.len = dist(r.a, r.b); r.gap = i ? dist(runs[i - 1].b, r.a) / 3 : 0; len += r.len + r.gap; });
    const k = Math.max(work, 500) / Math.max(1e-6, len);
    runs.forEach((r, i) => {
      if (!i) lead(r.a); else go(r.a, r.gap * k, { find: r.gap > 2 });
      const t0 = t;
      go(r.b, r.len * k);
      for (const [plot, u] of r.plots) at.push([plot, t0 + u * r.len * k]);
      if (r.last >= 8) waves.push(t + 60);
    });
  } else {
    const stops = visitOrder(groups, via.at(-1) ?? from);
    const each = n > 1 ? work / (n - 1) : 0;
    stops.forEach((g, i) => {
      const to = stopAt(g, i ? pos : via.at(-1) ?? from, free);
      // many places: it hardly stops, it rolls by
      const rest = each < 300 ? 0.15 : 0.35;
      if (!i) lead(to); else { t += each * rest; go(to, each * (1 - rest), { find: true }); }
      at.push([g, t]);
    });
    t += 420;                                    // it finishes the last one before it leaves
  }
  const end = t;
  if (id !== 'tractor') t += Math.max(0, STAY_MS - work);
  const leave = t;
  const home = [...[...via].reverse(), park];
  let len = 0; let p = pos;
  for (const q of home) { len += dist(p, q); p = q; }
  home.forEach((q, i) => go(q, HOME_MS * (len ? dist(pos, q) / len : 0), { find: i === 0 }));
  return { legs, at, waves, end, leave, total: t };
}

/** Corners driven round, not turned on the spot: every inner point gives way to a short curve. */
export function rounded(points, r = 0.9) {
  if (points.length < 3) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const la = dist(a, b); const lc = dist(b, c);
    if (la < 1e-6 || lc < 1e-6) continue;
    const q = Math.min(r, la / 2, lc / 2);
    const s = { x: b.x + ((a.x - b.x) / la) * q, z: b.z + ((a.z - b.z) / la) * q };
    const e = { x: b.x + ((c.x - b.x) / lc) * q, z: b.z + ((c.z - b.z) / lc) * q };
    for (const k of [0, 0.25, 0.5, 0.75, 1]) {
      const m = 1 - k;
      out.push({ x: m * m * s.x + 2 * m * k * b.x + k * k * e.x, z: m * m * s.z + 2 * m * k * b.z + k * k * e.z });
    }
  }
  out.push(points.at(-1));
  return out;
}
