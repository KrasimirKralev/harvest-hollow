// Where the yard's things stand (version 2, yard lane): one row just OUTSIDE the farm's fence, so no tile of the build
// grid is taken and nothing stands in front of a plot or a building. Pure (tested on small, middle and grown farms).
//
//   YARD_ITEMS                         [{ id, w }] in the order they get the places nearest to the first view (w = tiles)
//   yardLayout(state) -> layout        { key, side, spots: { [id]: spot }, lanterns: [{ x, z }], keepOut: [{ x, z }] }
//     spot = { id, x, z (tiles), yaw, w, inside: { x, z } (the farm's own tile straight across the fence), out: { x, z } }
//
// The rule: a row runs along a straight piece of the fence, about two tiles out. Of all such rows the one the first view of the
// farm (the farmhouse) shows best is taken, and every id gets ONE place on it, bought or not: a purchase moves nothing.
// The yard moves only when land is bought or the farmhouse is carried to another part of the farm.
import { landTiles, boundaryEdges, saleSigns, heightAt, PLACES, POND } from './ground.js';
import { openingView } from './camera.js';
import { TILE_M } from '../../../shared/content/config.js';
import { rewardLandRects } from './world-state.js';
import { defOf } from '../../../shared/content/index.js';
import { objFootprint } from '../../../shared/rules/grid.js';

const N = 64;
/** The layout's numbers, in tiles. */
export const YARD = Object.freeze({ row: 2.3, back: 1.7, deep: 3, gap: 0.55, sign: 1.25, lantern: 1.25, coarse: 2 });
export const YARD_ITEMS = Object.freeze([
  { id: 'snowman', w: 1.3 }, { id: 'lantern', w: 1.2 }, { id: 'wagon', w: 2.5 }, { id: 'tractor', w: 2.4 }, { id: 'feedcart', w: 1.4 },
  { id: 'town', w: 2.8 }, { id: 'foreman', w: 2.2 }, { id: 'shaker', w: 1.5 },
].map(Object.freeze));

/** The middle of the first view (camera.js openingView, tiles), coarsened: a small change on the farm moves nothing. */
function anchorOf(state) {
  const objs = Object.values(state.farm.objects);
  const o = objs.find((x) => x.def === 'farmhouse' && Number.isFinite(x.x));
  const c = (v) => Math.round(v / YARD.coarse) * YARD.coarse;
  if (o) {
    const [w, d] = objFootprint(o, defOf(o.def));
    const p = openingView({ x: o.x + w / 2, z: o.z + d / 2 }, objs.filter((x) => x.def === 'plot' && Number.isFinite(x.x) && x.gh === undefined));
    return { x: c(p.x), z: c(p.z) };
  }
  return { x: 28, z: 32 };                       // no farmhouse yet: the middle of the first land
}

/** How far a point is from the middle of a phone's first view round `a`: 1 = its edge (the view looks along -x -z). */
export function viewReach(p, a) {
  const dx = (p.x - a.x) * TILE_M; const dz = (p.z - a.z) * TILE_M;
  const side = (dx - dz) * Math.SQRT1_2; const down = (dx + dz) * Math.SQRT1_2 * 0.72;
  return Math.max(Math.abs(side) / 7, down < 0 ? -down / 12 : down / 10.5);
}

const inPad = (x, z, [cx, cz, rx, rz]) => ((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2 < 1.1;
const PADS = ['meadow', 'greenhouse', 'paddock', 'picnic', 'orchard'].map((k) => PLACES[k].pad);
/** Ground nothing may stand on: a pond, a bank, a place of the world. Tiles. */
function blockedAt(x, z) {
  const mx = x * TILE_M; const mz = z * TILE_M;
  return Math.abs(heightAt(mx, mz)) > 0.12 || PADS.some((p) => inPad(mx, mz, p)) || inPad(mx, mz, [POND.x, POND.z, POND.rx + 1.5, POND.rz + 1.5]);
}

/** Tiles from the fence to the row: a row between the farm and the eye stands further off, so that it covers no plot. */
const rowOut = (r) => (r.s > 0 ? YARD.row : YARD.back);
const pointOn = (r, t, out = rowOut(r)) => (r.horiz ? { x: t, z: r.f + r.s * out } : { x: r.f + r.s * out, z: t });

/** Every straight row beside the fence: { horiz, f (the fence line), s (+1 / -1 outward), from, to, edges: [t] }. */
function rowsOf(tiles) {
  const own = (x, z) => x >= 0 && z >= 0 && x < N && z < N && tiles[z * N + x] === 1;
  const lines = new Map();
  for (const [x0, z0, x1, z1] of boundaryEdges(tiles)) {
    const horiz = z0 === z1;
    const f = horiz ? z0 : x0; const t = horiz ? x0 : z0;
    const s = horiz ? (own(t, f) ? -1 : 1) : (own(f, t) ? -1 : 1);
    const k = `${horiz}|${f}|${s}`;
    if (!lines.has(k)) lines.set(k, { horiz, f, s, edges: [] });
    lines.get(k).edges.push(t);
  }
  const rows = [];
  for (const L of lines.values()) {
    const free = (t) => {
      if (t < -2 || t > N + 1) return false;
      for (let d = 0; d < YARD.deep; d++) {
        const c = L.s > 0 ? L.f + d : L.f - 1 - d;
        if (L.horiz ? own(t, c) : own(c, t)) return false;
      }
      const c = L.f + L.s * rowOut(L);
      return !(L.horiz ? blockedAt(t + 0.5, c) : blockedAt(c, t + 0.5));
    };
    const seen = new Set();
    for (const t0 of L.edges) {
      if (seen.has(t0) || !free(t0)) continue;
      let from = t0; let to = t0;
      while (free(from - 1)) from--;
      while (free(to + 1)) to++;
      const edges = L.edges.filter((t) => t >= from && t <= to);
      for (const t of edges) seen.add(t);
      // past the end of the fence the row may go on a little (beside the corner), never far into the wild
      rows.push({ ...L, from: Math.max(from, Math.min(...edges) - 6) + 0.3, to: Math.min(to, Math.max(...edges) + 6) + 0.7, edges });
    }
  }
  return rows;
}

/** Put every thing on row `r`, the first ones nearest to its best point: { spots, held }. */
function fillRow(r, signs) {
  // [from, to] along the row that a signpost for land holds
  const held = signs.map((s) => ({ c: r.horiz ? s.x : s.z, o: r.horiz ? s.z : s.x }))
    .filter((s) => Math.abs(s.o - (r.f + r.s * rowOut(r))) < 2.2).map((s) => [s.c - YARD.sign, s.c + YARD.sign]);
  const used = [...held];
  const spots = {};
  for (const it of YARD_ITEMS) {
    const half = it.w / 2 + YARD.gap / 2;
    let at = null;
    for (let d = 0; at === null && d <= r.to - r.from; d += 0.25) {
      for (const t of d ? [r.t + d, r.t - d] : [r.t]) {
        if (t - half < r.from || t + half > r.to || used.some(([p, q]) => t + half > p && t - half < q)) continue;
        at = t;
        break;
      }
    }
    if (at === null) continue;
    used.push([at - half, at + half]);
    spots[it.id] = { id: it.id, ...pointOn(r, at), yaw: r.horiz ? 0 : Math.PI / 2, w: it.w, t: at,
      inside: pointOn(r, at, -0.5), out: pointOn(r, at, rowOut(r) + 1.6) };
  }
  return { spots, held };
}

const cache = { sig: null, layout: null };

/** Where every thing of the yard stands on this farm. Pure; the last answer is kept while land and first view stay. */
export function yardLayout(state) {
  const expansions = state.farm.expansions ?? [];
  const extra = rewardLandRects(state);
  const a = anchorOf(state);
  const sig = `${[...expansions].sort().join(',')}|${extra.map((r) => r.join('.')).join(',')}|${a.x},${a.z}`;
  if (cache.sig === sig) return cache.layout;
  const signs = saleSigns(expansions);
  let best = null;
  for (const r of rowsOf(landTiles(expansions, undefined, extra))) {
    for (const t of r.edges) {
      const k = viewReach(pointOn(r, t + 0.5), a);
      if (!(r.k <= k)) { r.k = k; r.t = t + 0.5; }
    }
    const f = fillRow(r, signs);
    // how far from the first view the things stand, the first ones counting most; a thing without a place counts as far away
    const score = YARD_ITEMS.reduce((n, it, i) => n + (f.spots[it.id] ? Math.min(6, viewReach(f.spots[it.id], a)) : 12) / (1 + i), 0);
    if (!best || score < best.score - 1e-6) best = { score, r, ...f };
  }
  const spots = best ? best.spots : {};
  const lanterns = [];
  if (best) {
    // snow lanterns along the fence, one before every second gap, where no signpost stands
    const { r, held } = best;
    const ts = Object.values(spots).map((s) => s.t).sort((p, q) => p - q);
    for (let t = ts[0] - 1.2; t <= ts[ts.length - 1] + 1.6; t += 2.6) {
      if (t > r.from && t < r.to && !held.some(([p, q]) => t > p && t < q)) lanterns.push(pointOn(r, t, rowOut(r) - YARD.lantern));   // clear of a machine's wheels on the near row too
    }
  }
  const layout = { key: sig, anchor: a, side: best ? { horiz: best.r.horiz, f: best.r.f, s: best.r.s } : null, spots, lanterns,
    keepOut: Object.values(spots).map((s) => ({ x: s.x, z: s.z })) };
  cache.sig = sig; cache.layout = layout;
  return layout;
}
