// Snow on the roofs (v2, R2): a real blanket of snow, made from any building's own model at run time. No file, no artist
// step, so a new building gets its snow for free. Owned by the v2 `builds` lane.
//
//   snowCap(geometry, opts?) -> { position, normal, color, lift, index, eaves, tris } | null     pure (tested)
//        The model seen from above on a 14 cm grid: its top surface where it is higher than `minY` and not too steep.
//        Every height step (a dormer, a chimney, a lower roof against a wall) is an edge: the dormer wears its own snow and
//        the roof round it ends in a lip. A side that ends at a wall (a higher roof, a chimney) is no lip: the snow runs on
//        to the wall, so no roof shows in a gap between two roofs. A chimney is never one blanket with the ridge beside it.
//        The heights are smoothed, thickened with a rounded shoulder and meshed on a coarse
//        grid whose border nodes sit ON the outline, so the outline is a soft curve, not stairs. The normals come from the
//        smoothed field, never from the triangles: no facets. A last pass lifts every vertex until no roof shows through.
//        lift = metres above the roof (the grow-in sinks a vertex by it); eaves = [[ [x, y, z], ... ], ...] outer roof edges
//        in order, for the string lights. Null when nothing of the model can carry snow.
//   capSteps(geometry, opts?)      the same work as a generator (yields between small steps), for the per-frame budget
//   capKeyOf(key) -> key | null    which model keys wear a cap: buildings, homes and big decor; not fences, doors, sails, props
//   createSnowCaps({ statics, material, geometryFor }) -> caps
//        caps.ready(vis, { ms, drive }) -> Promise   the boot curtain waits for the roofs in view
//        caps.mesh (one batch, one draw call)  caps.update(winter, t, focus) -> 0|1 (1 while something is still to build or
//        settle)  caps.eavesWorld() -> [{ id, pts }]  caps.onChange(fn)  caps.stats()  caps.setMotion(mode)
//        It follows every add / move / hide / remove of the statics batch. Caps are built lazily, on the first winter frame,
//        nearest to the view first, at most `budgetMs` a frame, and each settles in over 0.9 s. Until then its roof is painted
//        white (the alpha of its colour in the statics, 2 .. 1; world-uniforms.js): no roof stands bare in winter.
import * as THREE from 'three';
import { createBatch } from './instancing.js';
import { models, addShaderPatch } from './models.js';
import { cheapShadows, terminatorShadows, shadowKernelKey } from './ground.js';

/** The look (metres): thickness on a big roof, the shoulder's radius, how far the outline hangs over the roof's edge,
 *  how far it has slid back from the low eaves in places (the roof's own colour shows there: a building stays itself in winter),
 *  curve = the tightest bend of its outline (no torn points), tuck = how far it runs on under a higher roof's eave,
 *  to the wall behind it. */
export const SNOW = Object.freeze({ cell: 0.14, step: 0.3, thick: 0.24, round: 0.5, over: 0.07, minY: 0.75, slope: 0.43, jump: 0.55, minArea: 0.55, slide: 0.42,
  curve: 0.36, tuck: 0.8 });

const hash2 = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
/** Smooth value noise, 0..1 (pure). */
function noise2(x, z) {
  const ix = Math.floor(x); const iz = Math.floor(z);
  let fx = x - ix; let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz) + (hash2(ix + 1, iz) - hash2(ix, iz)) * fx;
  const b = hash2(ix, iz + 1) + (hash2(ix + 1, iz + 1) - hash2(ix, iz + 1)) * fx;
  return a + (b - a) * fz;
}

/** Exact Euclidean distance (in cells) from every cell to the nearest cell where `on(i)` (Felzenszwalb's two passes). */
function distanceTo(on, W, D) {
  const INF = 1e12;
  const f = new Float64Array(W * D);
  for (let i = 0; i < f.length; i++) f[i] = on(i) ? 0 : INF;
  const n = Math.max(W, D);
  const g = new Float64Array(n); const v = new Int32Array(n); const z = new Float64Array(n + 1);
  const pass = (len, at) => {
    for (let q = 0; q < len; q++) g[q] = f[at(q)];
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; f[at(q)] = (q - v[k]) * (q - v[k]) + g[v[k]]; }
  };
  for (let x = 0; x < W; x++) pass(D, (q) => q * W + x);
  for (let y = 0; y < D; y++) pass(W, (q) => y * W + q);
  const out = new Float32Array(W * D);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(Math.min(f[i], 1e6));
  return out;
}

/** Shards: where two parts of the mesh hang together by one corner only, the smaller fan goes; so do the crumbs left over. */
function unpinch(idx, px, pz) {
  const N = px.length;
  for (let pass = 0; pass < 4; pass++) {
    const has = new Set(); const at = new Map(); const n = idx.length;
    for (let t = 0; t < n; t += 3) for (let m = 0; m < 3; m++) { has.add(idx[t + m] * N + idx[t + ((m + 1) % 3)]); let l = at.get(idx[t + m]); if (!l) at.set(idx[t + m], l = []); l.push(t); }
    const outs = new Map(); const drop = new Set();
    for (let t = 0; t < n; t += 3) for (let m = 0; m < 3; m++) { const a = idx[t + m]; if (!has.has(idx[t + ((m + 1) % 3)] * N + a)) outs.set(a, (outs.get(a) || 0) + 1); }
    for (const [v, o] of outs) {
      if (o < 2) continue;
      // the fans round this corner: triangles that share an edge through it
      const left = new Set(at.get(v)); const fans = [];
      while (left.size) {
        const fan = [left.values().next().value]; left.delete(fan[0]);
        for (let f = 0; f < fan.length; f++) for (const t of left) { let c = 0; for (let m = 0; m < 3; m++) for (let k = 0; k < 3; k++) if (idx[t + m] === idx[fan[f] + k]) c++; if (c > 1) { fan.push(t); left.delete(t); } }
        fans.push(fan);
      }
      fans.sort((x, y) => y.length - x.length);
      for (const f of fans.slice(1)) for (const t of f) drop.add(t);
    }
    if (!drop.size) break;
    let w = 0;
    for (let t = 0; t < n; t += 3) if (!drop.has(t)) { idx[w++] = idx[t]; idx[w++] = idx[t + 1]; idx[w++] = idx[t + 2]; }
    idx.length = w;
  }
  // islands under a quarter of a square metre
  const root = new Int32Array(N); for (let i = 0; i < N; i++) root[i] = i;
  const find = (i) => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
  for (let t = 0; t < idx.length; t += 3) { root[find(idx[t + 1])] = find(idx[t]); root[find(idx[t + 2])] = find(idx[t]); }
  const area = new Map();
  const areaOf = (t) => { const [a, b, d] = [idx[t], idx[t + 1], idx[t + 2]]; return Math.abs((pz[b] - pz[a]) * (px[d] - px[a]) - (px[b] - px[a]) * (pz[d] - pz[a])) / 2; };
  for (let t = 0; t < idx.length; t += 3) { const r = find(idx[t]); area.set(r, (area.get(r) || 0) + areaOf(t)); }
  let w = 0;
  for (let t = 0; t < idx.length; t += 3) if (area.get(find(idx[t])) >= 0.25) { const [a, b, d] = [idx[t], idx[t + 1], idx[t + 2]]; idx[w++] = a; idx[w++] = b; idx[w++] = d; }
  idx.length = w;
}

/** The work of one cap, in small steps (see the header). */
export function* capSteps(geo, { cell = SNOW.cell, step = SNOW.step, thick = SNOW.thick, round = SNOW.round, over = SNOW.over, minY = SNOW.minY,
  slope = SNOW.slope, jump = SNOW.jump, minArea = SNOW.minArea, slide = SNOW.slide, curve = SNOW.curve, tuck = SNOW.tuck } = {}) {
  const P = geo.getAttribute('position').array;
  const I = geo.getIndex().array;
  let x0 = Infinity; let x1 = -Infinity; let z0 = Infinity; let z1 = -Infinity; let top = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    if (P[i + 1] > top) top = P[i + 1];
    if (P[i + 1] < minY) continue;
    if (P[i] < x0) x0 = P[i]; if (P[i] > x1) x1 = P[i];
    if (P[i + 2] < z0) z0 = P[i + 2]; if (P[i + 2] > z1) z1 = P[i + 2];
  }
  if (!(top > minY) || !(x1 > x0) || !(z1 > z0)) return null;
  // the fine grid, with a margin for the overhang; symmetric about the model, so a symmetric roof gets symmetric snow
  const M = 5;
  const c = Math.max(cell, Math.max(x1 - x0, z1 - z0) / 110);
  const nx = Math.ceil((x1 - x0) / c / 2) * 2; const nz = Math.ceil((z1 - z0) / c / 2) * 2;
  const W = nx + 1 + 2 * M; const D = nz + 1 + 2 * M; const NQ = W * D;
  const ox = (x0 + x1) / 2 - ((W - 1) / 2) * c; const oz = (z0 + z1) / 2 - ((D - 1) / 2) * c;
  const H = new Float32Array(NQ).fill(-1e3);
  const ok = new Uint8Array(NQ);
  const flat = new Float32Array(NQ);                       // the top surface's upward normal, 0 where there is nothing
  // the highest point of ANYTHING in a cell, also of a beam or a tile thinner than the grid (step 9 keeps the snow above it)
  const peak = new Float32Array(NQ).fill(-1e3);
  const splat = (ax, ay, az, bx2, by2, bz2) => {
    const n = Math.min(60, Math.ceil(Math.hypot(bx2 - ax, bz2 - az) / (c * 0.6)));
    for (let m = 0; m <= n; m++) {
      const t = n ? m / n : 0; const y = ay + (by2 - ay) * t;
      const q = Math.round((az + (bz2 - az) * t - oz) / c) * W + Math.round((ax + (bx2 - ax) * t - ox) / c);
      if (y > peak[q]) peak[q] = y;
    }
  };

  // 1. the model from above: the highest surface at every cell, and whether snow can lie on it
  for (let t = 0; t < I.length; t += 3) {
    if (t % 1200 === 1197) yield;
    const a = I[t] * 3; const b = I[t + 1] * 3; const d = I[t + 2] * 3;
    const ay = P[a + 1]; const by = P[b + 1]; const dy = P[d + 1];
    if (ay < minY && by < minY && dy < minY) continue;
    const ax = P[a]; const az = P[a + 2]; const e1x = P[b] - ax; const e1z = P[b + 2] - az; const e2x = P[d] - ax; const e2z = P[d + 2] - az;
    const ny = e1z * e2x - e1x * e2z;                       // twice the area seen from above (up-facing > 0)
    if (ny < 1e-7) continue;
    const e1y = by - ay; const e2y = dy - ay;
    if (ay > minY) splat(ax, ay, az, P[b], by, P[b + 2]);
    if (by > minY) splat(P[b], by, P[b + 2], P[d], dy, P[d + 2]);
    if (dy > minY) splat(P[d], dy, P[d + 2], ax, ay, az);
    const nX = e1y * e2z - e1z * e2y; const nZ = e1x * e2y - e1y * e2x;
    const up = ny / Math.sqrt(nX * nX + ny * ny + nZ * nZ);
    const lx = Math.min(0, e1x, e2x) + ax; const hx = Math.max(0, e1x, e2x) + ax;
    const lz = Math.min(0, e1z, e2z) + az; const hz = Math.max(0, e1z, e2z) + az;
    const i0 = Math.max(0, Math.ceil((lx - ox) / c - 0.02)); const i1 = Math.min(W - 1, Math.floor((hx - ox) / c + 0.02));
    const j0 = Math.max(0, Math.ceil((lz - oz) / c - 0.02)); const j1 = Math.min(D - 1, Math.floor((hz - oz) / c + 0.02));
    for (let j = j0; j <= j1; j++) {
      const pz = oz + j * c - az;
      for (let i = i0; i <= i1; i++) {
        const px = ox + i * c - ax;
        const u = (pz * e2x - px * e2z) / ny; const v = (e1z * px - e1x * pz) / ny;
        if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
        const y = ay + u * e1y + v * e2y; const q = j * W + i;
        if (y > H[q] + 1e-4 || (y > H[q] - 1e-3 && up > flat[q])) { H[q] = y; flat[q] = up; }
      }
    }
  }
  // a chimney, a finial, a post: what no straight line a stride long can lie on. It may be as high as the ridge beside it,
  // but the two are never one blanket (that drew a torn peak from the ridge to the chimney pot)
  const tower = new Uint8Array(NQ);
  {
    const half = Math.max(2, Math.round(0.5 / c)); const flatTop = new Float32Array(NQ).fill(-1e3); const low = new Float32Array(NQ);
    for (const s of [1, W, W + 1, W - 1]) {
      const n = s === 1 || s === W ? half : Math.max(1, Math.round(half * 0.71));
      const at = (F, q, m) => { const r = q + s * m; return r >= 0 && r < NQ ? F[r] : -1e3; };
      for (let q = 0; q < NQ; q++) { let y = H[q]; for (let m = 1; m <= n && y > -1e2; m++) y = Math.min(y, at(H, q, m), at(H, q, -m)); low[q] = y; }
      for (let q = 0; q < NQ; q++) { let y = low[q]; for (let m = 1; m <= n; m++) y = Math.max(y, at(low, q, m), at(low, q, -m)); if (y > flatTop[q]) flatTop[q] = y; }
      yield;
    }
    for (let q = 0; q < NQ; q++) if (H[q] >= minY && flatTop[q] >= minY && H[q] > flatTop[q] + 0.3) tower[q] = 1;
    // (one cell of it is a beam's tip, not a chimney: it takes two in a row, both ways)
    for (let q = 0; q < NQ; q++) if (tower[q] && !((tower[q - 1] || tower[q + 1]) && (tower[q - W] || tower[q + W]))) tower[q] = 0;
  }
  // how steep it is, averaged over the neighbours on the same level: on a faceted dome the snow ends in a circle, not a star
  let soft = flat;
  for (let k = 0; k < 3; k++) {
    const next = new Float32Array(NQ);
    for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) {
      const q = j * W + i;
      if (H[q] < minY) continue;
      let s = soft[q] * 2; let n = 2;
      for (const r of [q - 1, q + 1, q - W, q + W]) if (H[r] >= minY && Math.abs(H[r] - H[q]) < jump) { s += soft[r]; n++; }
      next[q] = s / n;
    }
    soft = next;
    yield;
  }
  for (let q = 0; q < NQ; q++) ok[q] = H[q] >= minY && soft[q] >= slope ? 1 : 0;
  yield;

  // 2. pinholes (the gaps between shingles, a thin beam): filled from their neighbours
  for (let k = 0; k < 2; k++) {
    const fill = [];
    for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) {
      const q = j * W + i;
      if (ok[q]) continue;
      let n = 0; let s = 0; let lo = 1e3; let hi = -1e3;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const r = q + b * W + a; if (ok[r]) { n++; s += H[r]; if (H[r] < lo) lo = H[r]; if (H[r] > hi) hi = H[r]; } }
      if (n >= 5 && hi - lo < jump * 1.6 && H[q] < hi + jump * 0.5) fill.push(q, Math.max(s / n, H[q]));
    }
    for (let i = 0; i < fill.length; i += 2) { ok[fill[i]] = 1; H[fill[i]] = fill[i + 1]; }
    if (!fill.length) break;
  }

  // 3. every height step is an edge: the lower side stays clear of it (a strip one coarse step wide, so the mesh can never
  //    bridge it): the upper roof hangs its lip over it, a dormer's walls stand free
  const wall = new Uint8Array(NQ);
  for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) {
    const q = j * W + i;
    if (!ok[q]) continue;
    for (const r of [q - 1, q + 1, q - W, q + W]) if (H[r] > -1e2 && (H[r] > H[q] + jump || (tower[r] && !tower[q] && H[r] > H[q] - jump))) { wall[q] = 1; break; }
  }
  yield;
  const dWall = distanceTo((q) => wall[q] === 1, W, D);
  yield;
  const keepOff = Math.max(1, (step * 0.62) / c);
  const mask = new Uint8Array(NQ);
  for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) {
    const q = j * W + i;
    if (!ok[q]) continue;
    if (dWall[q] < keepOff) {
      // near a wall: cleared only when it is this cell's own level that ends there (not the higher roof beside it)
      const R = Math.ceil(keepOff); let near = false;
      for (let b = -R; b <= R && !near; b++) for (let a = -R; a <= R; a++) {
        const jj = j + b; const ii = i + a;
        if (jj < 0 || ii < 0 || jj >= D || ii >= W || a * a + b * b > keepOff * keepOff) continue;
        const r = jj * W + ii;
        if (wall[r] && Math.abs(H[r] - H[q]) < jump + 2 * c * Math.hypot(a, b)) { near = true; break; }
      }
      if (near) continue;
    }
    mask[q] = 1;
  }
  // tongues and slivers narrower than a hand's stretch melt away (between two dormers, along a sign): an opening of the mask
  yield;
  const thin = 1.5;
  let d0 = distanceTo((q) => mask[q] === 0, W, D);
  yield;
  const dCore = distanceTo((q) => d0[q] > thin, W, D);
  yield;
  for (let q = 0; q < NQ; q++) if (mask[q] && dCore[q] > thin + 0.4) mask[q] = 0;
  yield;
  // what sticks out a hand beyond the roof (the end of a ridge beam, a rafter) lies under the snow too
  const reach = distanceTo((q) => mask[q] === 1, W, D); const joins = [];
  yield;
  for (let j = 2; j < D - 2; j++) for (let i = 2; i < W - 2; i++) {
    const q = j * W + i;
    if (mask[q] || wall[q] || peak[q] < minY || reach[q] > 1.5) continue;
    for (const r of [q - 1, q + 1, q - W, q + W, q - W - 1, q - W + 1, q + W - 1, q + W + 1]) if (mask[r] && Math.abs(H[r] - peak[q]) < jump) { joins.push(q, peak[q]); break; }
  }
  for (let i = 0; i < joins.length; i += 2) { mask[joins[i]] = 1; H[joins[i]] = joins[i + 1]; }
  yield;

  // 4. patches: a crumb (a post, a pot, a rail) carries no blanket
  const label = new Int32Array(NQ).fill(-1);
  d0 = distanceTo((q) => mask[q] === 0, W, D);
  yield;
  const patches = [];
  const stack = [];
  for (let q0 = 0; q0 < NQ; q0++) {
    if (!mask[q0] || label[q0] >= 0) continue;
    const id = patches.length; const p = { n: 0, deep: 0, lo: 1e3, hi: -1e3 };
    label[q0] = id; stack.push(q0);
    while (stack.length) {
      const q = stack.pop();
      p.n++; if (d0[q] > p.deep) p.deep = d0[q]; if (H[q] < p.lo) p.lo = H[q]; if (H[q] > p.hi) p.hi = H[q];
      for (const r of [q - 1, q + 1, q - W, q + W]) if (mask[r] && label[r] < 0 && tower[r] === tower[q] && Math.abs(H[r] - H[q]) < jump + 0.12) { label[r] = id; stack.push(r); }
    }
    // nor does a small thing low on a wall: the bakery's loaf, a shelf, a sign is what the building is known by
    const area = p.n * c * c;
    p.keep = area >= minArea && p.deep * c >= 0.2 && !(area < 1 && p.hi < top * 0.62);
    p.thick = Math.min(thick, Math.max(0.1, 0.4 * p.deep * c));
    patches.push(p);
  }
  let any = false;
  for (let q = 0; q < NQ; q++) if (mask[q]) { if (patches[label[q]].keep) any = true; else { mask[q] = 0; label[q] = -1; } }
  if (!any) return null;
  yield;

  // 5. the signed distance to the outline (metres, + inside). The outline has two kinds of side: open air (an eave, a
  //    gable: the snow slides back, hangs over, ends in a lip) and a WALL (a higher roof, a dormer's cheek, a chimney: the
  //    snow lies up against it; step 10 runs it on under the eave above). `Sa` is the distance to the air alone.
  const byWall = new Uint8Array(NQ); const own = label.slice();   // own = the patch a cell just outside belongs to
  {
    const near = new Float32Array(NQ).fill(NaN);
    for (let q = 0; q < NQ; q++) if (mask[q]) near[q] = H[q];
    for (let k = 0; k < 4; k++) {
      const add = [];
      for (let q = W; q < NQ - W; q++) {
        if (own[q] >= 0) continue;
        let lo = 1e3; let l = -1; for (const r of [q - 1, q + 1, q - W, q + W]) if (own[r] >= 0 && near[r] < lo) { lo = near[r]; l = own[r]; }
        if (l >= 0) add.push(q, lo, l);
      }
      for (let i = 0; i < add.length; i += 3) { near[add[i]] = add[i + 1]; own[add[i]] = add[i + 2]; }
      for (let i = 0; i < add.length; i += 3) {
        // something that stands higher within a hand's breadth, and is not this patch's own upper part
        const q = add[i]; const h = add[i + 1] + jump * 0.8;
        for (let b = -2; b <= 2 && !byWall[q]; b++) for (let a = -2; a <= 2; a++) { const r = q + b * W + a; if (r >= 0 && r < NQ && H[r] > h && !(mask[r] && label[r] === add[i + 2])) { byWall[q] = 1; break; } }
      }
      yield;
    }
  }
  const airD = distanceTo((q) => mask[q] === 0 && byWall[q] === 0, W, D);
  yield;
  const wallD = distanceTo((q) => mask[q] === 0 && byWall[q] === 1, W, D);
  yield;
  // a gap beside a wall is the lower patch's; for the higher roof above it, it is open air: its snow rounds off there
  const brink = new Float32Array(NQ).fill(1e3);
  for (let j = 0; j < D; j++) {
    if (j % 24 === 23) yield;
    for (let i = 0; i < W; i++) {
      const q = j * W + i;
      if (!mask[q] || wallD[q] > 4) continue;
      let most = 1e6;
      for (let b = -4; b <= 4; b++) for (let a = -4; a <= 4; a++) {
        const r = q + b * W + a;
        if (i + a >= 0 && i + a < W && r >= 0 && r < NQ && byWall[r] && own[r] !== label[q] && a * a + b * b < most) most = a * a + b * b;
      }
      if (most < 1e6) brink[q] = (Math.sqrt(most) - 0.5) * c;
    }
  }
  yield;
  const d1 = distanceTo((q) => mask[q] === 1, W, D);
  yield;
  let Sa = new Float32Array(NQ);
  for (let q = 0; q < NQ; q++) Sa[q] = (airD[q] > 0 ? airD[q] - 0.5 : 0.5 - d1[q]) * c;
  let tmp = new Float32Array(NQ);
  const blur = (F) => {
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) { const q = j * W + i; tmp[q] = 0.5 * F[q] + 0.25 * (F[i ? q - 1 : q] + F[i < W - 1 ? q + 1 : q]); }
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) { const q = j * W + i; F[q] = 0.5 * tmp[q] + 0.25 * (tmp[j ? q - W : q] + tmp[j < D - 1 ? q + W : q]); }
  };
  blur(Sa); blur(Sa);
  yield;
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) { const q = j * W + i; Sa[q] += over + 0.13 * (noise2((ox + i * c) * 1.25 + 7.3, (oz + j * c) * 1.25 + top) - 0.45); }
  yield;
  // it has slid a little from the low eaves: an uneven strip of roof shows there (only on a big sloping roof)
  if (slide > 0) {
    for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
      const q = j * W + i; const p = own[q] >= 0 ? patches[own[q]] : null;
      if (!p || p.hi - p.lo < 0.7 || p.n * c * c < 3) continue;
      const y = mask[q] ? H[q] : p.lo;
      const up = Math.min(1, Math.max(0, (y - p.lo) / (0.45 * (p.hi - p.lo)))); const low = 1 - up * up * (3 - 2 * up);
      const w = noise2((ox + i * c) * 0.62 + 31.7, (oz + j * c) * 0.62 + top * 3.1);
      Sa[q] -= slide * low * (0.3 + 0.7 * w * w * (3 - 2 * w));
    }
    yield;
  }
  // no bend tighter than `curve`: tongues narrower than twice that melt away, notches fill up (an opening, then a closing;
  // a wall counts as snow, so the outline runs straight into it)
  if (curve > 0) {
    const r = curve / c; const full = Sa.slice();
    const dIn = distanceTo((q) => !byWall[q] && Sa[q] <= 0, W, D);
    yield;
    const dCore = distanceTo((q) => dIn[q] > r, W, D);
    yield;
    for (let q = 0; q < NQ; q++) Sa[q] = dIn[q] > r ? dIn[q] : r - dCore[q];
    const dOut = distanceTo((q) => Sa[q] > 0, W, D);
    yield;
    const dFar = distanceTo((q) => dOut[q] > r, W, D);
    yield;
    // (a chimney's or a post's small cap is rounder than that by itself)
    for (let q = 0; q < NQ; q++) Sa[q] = (own[q] >= 0 && patches[own[q]].deep < 2.6 * r) ? full[q] : Math.min(full[q] + slide, (Sa[q] > 0 ? Math.max(Sa[q], dFar[q] - r) : dFar[q] - r) * c);
    blur(Sa); blur(Sa);
    yield;
  }
  // the outline of both kinds: a gap keeps its own two edges (a blur would close it, and the mesh would bridge the step)
  const S = new Float32Array(NQ);
  const gap = (q) => (wallD[q] > 0 ? wallD[q] - 0.5 : 0.5 - d1[q]) * c;
  for (let q = 0; q < NQ; q++) S[q] = Math.min(Sa[q], gap(q));
  blur(S);
  for (let q = 0; q < NQ; q++) if (wallD[q] <= 2) S[q] = Math.min(S[q], gap(q));
  yield;

  // 6. the heights: spread past the outline (nearest patch cell), then smoothed without mixing two levels
  const Y = new Float32Array(NQ);
  for (let q = 0; q < NQ; q++) Y[q] = mask[q] ? H[q] : NaN;
  const T = new Float32Array(NQ);
  // a steep roof holds less than a gentle one (and a small dormer on it keeps its shape)
  for (let q = 0; q < NQ; q++) T[q] = mask[q] ? patches[label[q]].thick * (0.5 + 0.5 * Math.min(1, Math.max(0, (soft[q] - 0.5) / 0.32))) : 0;
  for (let k = 0; k < 4; k++) {
    const add = [];
    for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) {
      const q = j * W + i;
      if (!Number.isNaN(Y[q]) || S[q] < -2.2 * c) continue;
      // a cell between two levels belongs to the higher one (its lip hangs over); the slope goes on DOWN past the edge
      let best = -1e3; let bt = 0; let n = 0; let s = 0;
      for (const [r, o] of [[q - 1, q - 2], [q + 1, q + 2], [q - W, q - 2 * W], [q + W, q + 2 * W]]) {
        if (Number.isNaN(Y[r]) || !T[r]) continue;
        const e = o >= 0 && o < NQ && !Number.isNaN(Y[o]) && Math.abs(Y[o] - Y[r]) < jump ? Math.min(Y[r] + 0.04, Y[r] + (Y[r] - Y[o]) * 0.8) : Y[r];
        if (e > best + jump) { best = e; s = e; n = 1; bt = T[r]; } else if (e > best - jump) { s += e; n++; if (e > best) best = e; bt = Math.max(bt, T[r]); }
      }
      if (n) add.push(q, s / n, bt);
    }
    for (let i = 0; i < add.length; i += 3) { Y[add[i]] = add[i + 1]; T[add[i]] = add[i + 2]; }
  }
  yield;
  // a chimney's brick next to a blanket stands out of it: step 9 does not heap the snow over it
  const brick = new Uint8Array(NQ);
  for (let q = W + 1; q < NQ - W - 1; q++) if (!tower[q] || !mask[q]) for (const r of [q, q - 1, q + 1, q - W, q + W, q - W - 1, q - W + 1, q + W - 1, q + W + 1]) if (tower[r]) { brick[q] = 1; break; }
  const raw = Y.slice();
  const B = new Float32Array(NQ).fill(NaN);
  const smooth = (A) => {
    for (let j = 1; j < D - 1; j++) for (let i = 1; i < W - 1; i++) {
      const q = j * W + i;
      if (Number.isNaN(A[q])) { B[q] = NaN; continue; }
      let s = A[q] * 2; let n = 2;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const v = A[q + b * W + a];
        if ((a || b) && !Number.isNaN(v) && Math.abs(v - A[q]) < jump) { const w = a && b ? 0.5 : 1; s += v * w; n += w; }
      }
      B[q] = s / n;
    }
    A.set(B);
  };
  for (let k = 0; k < 3; k++) { yield; smooth(Y); }
  yield;
  // 7. the snow's own top: the smoothed roof + a rounded shoulder, a little deeper here and thinner there
  const F = new Float32Array(NQ);
  const shoulder = (d) => { const t = Math.min(1, Math.max(0, d / round)); return 0.5 + 0.5 * Math.sqrt(1 - (1 - t) * (1 - t)); };
  for (let j = 0; j < D; j++) for (let i = 0; i < W; i++) {
    const q = j * W + i;
    F[q] = Number.isNaN(Y[q]) ? NaN : Y[q] + T[q] * shoulder(Math.min(Sa[q], brink[q])) * (0.86 + 0.3 * noise2((ox + i * c) * 0.6 + 3.1, (oz + j * c) * 0.6 + 11.7));
  }
  yield;
  const L = F.slice();                                   // the light's own, softer field: no crease where a dormer meets the roof
  for (let k = 0; k < 4; k++) { yield; smooth(L); }
  yield;

  // 8. the mesh: a coarse grid; nodes near the outline move onto it, so the outline is a clean curve
  const k = Math.max(2, Math.round(step / c)); const s = k * c;
  const cw = Math.floor((W - 3) / k) + 1; const cd = Math.floor((D - 3) / k) + 1;
  const bx = Math.floor((W - 1 - (cw - 1) * k) / 2); const bz = Math.floor((D - 1 - (cd - 1) * k) / 2);
  /** Bilinear read of a field at grid coordinates (cells); NaN corners are left out. */
  const read = (A, u, v) => {
    const i = Math.min(W - 2, Math.max(0, Math.floor(u))); const j = Math.min(D - 2, Math.max(0, Math.floor(v)));
    const fu = u - i; const fv = v - j; const q = j * W + i;
    let a = 0; let w = 0;
    for (const [r, g] of [[q, (1 - fu) * (1 - fv)], [q + 1, fu * (1 - fv)], [q + W, (1 - fu) * fv], [q + W + 1, fu * fv]]) if (!Number.isNaN(A[r]) && g > 0) { a += A[r] * g; w += g; }
    return w > 1e-3 ? a / w : NaN;
  };
  /** The same for a height field, on ONE level: corners a step away from the nearest one are left out (never half a wall high). */
  const level = (A, u, v) => {
    const i = Math.min(W - 2, Math.max(0, Math.floor(u))); const j = Math.min(D - 2, Math.max(0, Math.floor(v)));
    const fu = u - i; const fv = v - j; const q = j * W + i;
    const c4 = [q, (1 - fu) * (1 - fv), q + 1, fu * (1 - fv), q + W, (1 - fu) * fv, q + W + 1, fu * fv];
    let r0 = -1; let g0 = 1e-4;
    for (let m = 0; m < 8; m += 2) if (!Number.isNaN(raw[c4[m]]) && c4[m + 1] > g0) { g0 = c4[m + 1]; r0 = c4[m]; }
    if (r0 < 0) return NaN;
    let a = 0; let w = 0;
    for (let m = 0; m < 8; m += 2) if (!Number.isNaN(A[c4[m]]) && Math.abs(raw[c4[m]] - raw[r0]) < jump) { a += A[c4[m]] * c4[m + 1]; w += c4[m + 1]; }
    return w > 1e-4 ? a / w : NaN;
  };
  const px = []; const py = []; const pz = []; const nX = []; const nY = []; const nZ = []; const roofY = []; const gu = []; const gv = []; const rim = [];
  const node = new Int32Array(cw * cd).fill(-1);
  for (let j = 0; j < cd; j++) for (let i = 0; i < cw; i++) {
    if (i === 0 && j % 4 === 3) yield;
    let u = bx + i * k; let v = bz + j * k;
    let sd = read(S, u, v);
    if (sd < -0.5 * s) continue;
    let edge = false;
    if (sd < 0.5 * s) {
      // walk to the outline along the distance field's own slope (two short steps)
      for (let w = 0; w < 2; w++) {
        const gx = (read(S, u + 0.8, v) - read(S, u - 0.8, v)) / (1.6 * c); const gz = (read(S, u, v + 0.8) - read(S, u, v - 0.8)) / (1.6 * c);
        const gl = Math.max(0.35, gx * gx + gz * gz);
        const mv = Math.max(-0.7 * s, Math.min(0.7 * s, sd)) / gl;
        u -= (gx * mv) / c; v -= (gz * mv) / c;
        sd = read(S, u, v);
      }
      if (Math.abs(sd) > 0.3 * s && sd < 0) continue;
      edge = true;
    }
    const y = level(F, u, v);
    if (Number.isNaN(y)) continue;
    // the normal of the smooth field, over a hand's width
    const h = 1.15;
    const dif = (a, b, m) => { const l = Number.isNaN(a) || Math.abs(a - m) > jump * 1.7 ? m : a; const r = Number.isNaN(b) || Math.abs(b - m) > jump * 1.7 ? m : b; return (r - l) / ((l === m || r === m ? h : 2 * h) * c); };
    const l0 = level(L, u, v);
    const fx = dif(level(L, u - h, v), level(L, u + h, v), l0); const fz = dif(level(L, u, v - h), level(L, u, v + h), l0);
    const nl = Math.sqrt(fx * fx + 1 + fz * fz);
    node[j * cw + i] = px.length;
    px.push(ox + u * c); py.push(y); pz.push(oz + v * c); nX.push(-fx / nl); nY.push(1 / nl); nZ.push(-fz / nl);
    roofY.push(level(raw, u, v)); gu.push(u); gv.push(v); rim.push(edge ? 1 : 0);
  }
  yield;
  const idx = [];
  /** Is there a step in the roof between two nodes? (a slope climbs evenly; a step jumps within one cell) */
  const torn = (a, b) => {
    const rise = roofY[b] - roofY[a];
    if (Math.abs(rise) < jump) return false;
    const n = Math.ceil(Math.hypot(gu[b] - gu[a], gv[b] - gv[a]) * 1.5); let last = roofY[a]; let most = 0;
    for (let m = 1; m <= n; m++) { const y = level(raw, gu[a] + ((gu[b] - gu[a]) * m) / n, gv[a] + ((gv[b] - gv[a]) * m) / n); if (Number.isNaN(y)) return true; most = Math.max(most, Math.abs(y - last)); last = y; }
    return most > jump * 0.95 && most > (Math.abs(rise) / n) * 1.9;
  };
  const tri = (a, b, d) => {
    // levels never join, and a triangle of outline nodes must not close a hole
    if (Math.max(Math.abs(roofY[a] - roofY[b]), Math.abs(roofY[b] - roofY[d]), Math.abs(roofY[a] - roofY[d])) > s * 2.4 + 0.1) return;
    if (torn(a, b) || torn(b, d) || torn(d, a)) return;
    if (rim[a] && rim[b] && rim[d] && read(S, (gu[a] + gu[b] + gu[d]) / 3, (gv[a] + gv[b] + gv[d]) / 3) < 0.02) return;
    const ar = (pz[b] - pz[a]) * (px[d] - px[a]) - (px[b] - px[a]) * (pz[d] - pz[a]);
    if (ar < 1e-4) return;
    idx.push(a, b, d);
  };
  for (let j = 0; j < cd - 1; j++) for (let i = 0; i < cw - 1; i++) {
    if (i === 0 && j % 5 === 4) yield;
    const a = node[j * cw + i]; const b = node[j * cw + i + 1]; const d = node[(j + 1) * cw + i]; const e = node[(j + 1) * cw + i + 1];
    const n = (a >= 0) + (b >= 0) + (d >= 0) + (e >= 0);
    if (n < 3) continue;
    if (n === 3) { if (a < 0) tri(b, d, e); else if (b < 0) tri(a, d, e); else if (d < 0) tri(a, e, b); else tri(a, d, b); continue; }
    if (Math.abs(py[a] - py[e]) < Math.abs(py[b] - py[d])) { tri(a, d, e); tri(a, e, b); } else { tri(a, d, b); tri(b, d, e); }
  }
  if (!idx.length) return null;
  yield;
  unpinch(idx, px, pz);
  yield;
  if (!idx.length) return null;

  // the model's edges that come near the snow's top, point by point: a ridge beam's tip may lie between two cells of the grid
  const near = new Map();
  for (let t = 0; t < I.length; t += 3) {
    if (t % 1200 === 1197) yield;
    const a = I[t] * 3; const b = I[t + 1] * 3; const d = I[t + 2] * 3;
    if ((P[b + 2] - P[a + 2]) * (P[d] - P[a]) - (P[b] - P[a]) * (P[d + 2] - P[a + 2]) < 1e-7) continue;
    for (const [m, o] of [[a, b], [b, d], [d, a]]) {
      if (P[m + 1] < minY && P[o + 1] < minY) continue;
      const n = Math.min(80, Math.max(1, Math.ceil(Math.hypot(P[o] - P[m], P[o + 2] - P[m + 2]) / (c * 0.5))));
      for (let e = 0; e < n; e++) {
        const y = P[m + 1] + ((P[o + 1] - P[m + 1]) * e) / n;
        if (y < minY) continue;
        const u = (P[m] + ((P[o] - P[m]) * e) / n - ox) / c; const v = (P[m + 2] + ((P[o + 2] - P[m + 2]) * e) / n - oz) / c;
        const q = Math.round(v) * W + Math.round(u);
        if (y <= F[q] - 0.2) continue;                     // (no field here = right at the outline: looked at too)
        let l = near.get(q); if (!l) near.set(q, l = []);
        l.push(u, v, y);
      }
    }
  }
  yield;

  // 9. nothing of the roof may show through: every cell under a triangle lifts it where the snow is too thin
  for (let t = 0; t < idx.length; t += 3) {
    if (t % 450 === 447) yield;
    const a = idx[t]; const b = idx[t + 1]; const d = idx[t + 2];
    const e1x = gu[b] - gu[a]; const e1z = gv[b] - gv[a]; const e2x = gu[d] - gu[a]; const e2z = gv[d] - gv[a];
    const ar = e1z * e2x - e1x * e2z;
    if (ar < 1e-6) continue;
    let need = 0;
    /** The snow must lie a hand's breadth over height h at grid point (gx, gz), when that point is under this triangle. */
    const over1 = (gx, gz, q, h0) => {
      const u = ((gz - gv[a]) * e2x - (gx - gu[a]) * e2z) / ar; const v = (e1z * (gx - gu[a]) - e1x * (gz - gv[a])) / ar;
      if (u < -0.01 || v < -0.01 || u + v > 1.01 || brick[q]) return;
      const y = py[a] + u * (py[b] - py[a]) + v * (py[d] - py[a]);
      // what stands out a little is snowed under; a higher level beside it (a wall, a dormer) is not this triangle's
      const own = roofY[a] + u * (roofY[b] - roofY[a]) + v * (roofY[d] - roofY[a]);
      const h = h0 < own + 0.38 ? h0 : mask[q] && H[q] < own + jump * 0.8 ? H[q] : -1e3;
      if (h + 0.05 - y > need) need = h + 0.05 - y;
    };
    const jb = Math.min(D - 1, Math.floor(Math.max(gv[a], gv[b], gv[d])) + 1); const ib = Math.min(W - 1, Math.floor(Math.max(gu[a], gu[b], gu[d])) + 1);
    for (let j = Math.max(0, Math.ceil(Math.min(gv[a], gv[b], gv[d])) - 1); j <= jb; j++) for (let i = Math.max(0, Math.ceil(Math.min(gu[a], gu[b], gu[d])) - 1); i <= ib; i++) {
      const q = j * W + i;
      if (peak[q] < minY) continue;
      over1(i, j, q, peak[q]);
      const l = near.get(q);
      if (l) for (let m = 0; m < l.length; m += 3) over1(l[m], l[m + 1], q, l[m + 2]);
    }
    if (need > 0) { py[a] += need; py[b] += need; py[d] += need; }
  }
  yield;

  // the light flows: every normal takes in its neighbours' (a dormer's fold is a dent in the snow, not a crease)
  for (let pass = 0; pass < 2; pass++) {
    const ax = Float32Array.from(nX, (v) => v * 2.5); const ay = Float32Array.from(nY, (v) => v * 2.5); const az = Float32Array.from(nZ, (v) => v * 2.5);
    for (let t = 0; t < idx.length; t += 3) for (let m = 0; m < 3; m++) { const a = idx[t + m]; const b = idx[t + ((m + 1) % 3)]; ax[a] += nX[b]; ay[a] += nY[b]; az[a] += nZ[b]; }
    for (let i = 0; i < ax.length; i++) { const l = Math.hypot(ax[i], ay[i], az[i]) || 1; nX[i] = ax[i] / l; nY[i] = ay[i] / l; nZ[i] = az[i] / l; }
  }

  yield;

  // 10. the lip: two rings round every open edge, welded to the top, rolling from "up and out" to "down and under"
  const N0 = px.length;
  const next = new Map(); const seen = new Set();
  for (let t = 0; t < idx.length; t += 3) for (let m = 0; m < 3; m++) seen.add(idx[t + m] * N0 + idx[t + ((m + 1) % 3)]);
  const open = [];
  for (let t = 0; t < idx.length; t += 3) for (let m = 0; m < 3; m++) { const a = idx[t + m]; const b = idx[t + ((m + 1) % 3)]; if (!seen.has(b * N0 + a)) { open.push(a, b); next.set(a, b); } }
  const outX = new Float32Array(N0); const outZ = new Float32Array(N0);
  for (let i = 0; i < open.length; i += 2) {
    const a = open[i]; const b = open[i + 1];
    const ex = px[b] - px[a]; const ez = pz[b] - pz[a];            // the inside lies left of a -> b seen from above
    for (const m of [a, b]) { outX[m] += -ez; outZ[m] += ex; }
  }
  const colr = []; const lift = [];
  for (let i = 0; i < N0; i++) {
    // the snow's own form: bluer in its dents and toward its edge, whiter on its swells (a flat white has no shape at noon)
    const dent = Math.max(-1, Math.min(1, (level(L, gu[i], gv[i]) - level(F, gu[i], gv[i])) * 14)) || 0;
    const broad = noise2(px[i] * 0.55 + 21.3, pz[i] * 0.55 + 4.8) * 0.65 + noise2(px[i] * 1.5 + 2.7, pz[i] * 1.5 + 8.1) * 0.35;
    const k = 0.05 + 0.2 * Math.max(0, dent) + 0.95 * Math.max(0, broad - 0.4) + 0.22 * (1 - Math.min(1, Math.max(0, read(S, gu[i], gv[i])) / 0.7));
    const m = Math.min(1, k);
    colr.push(0.95 - 0.21 * m, 0.968 - 0.14 * m, 1 - 0.03 * m); lift.push(Math.max(0.05, py[i] - roofY[i] + 0.04));
  }
  /** How far the snow can run on from here under something higher (a roof's eave, a dormer, a chimney), 0 = open air. */
  const wallOut = (m) => {
    let far = 0;
    for (let d = 0.1; d <= tuck; d += c * 0.5) {
      const i = Math.round(gu[m] + (outX[m] * d) / c); const j = Math.round(gv[m] + (outZ[m] * d) / c);
      if (i >= 0 && j >= 0 && i < W && j < D && H[j * W + i] > roofY[m] + jump * 0.8) far = d; else if (far || d > 0.42) break;
    }
    return far;
  };
  const ring1 = new Map(); const ring2 = new Map();
  const add = (x, y, z, a, b, d, tone, up) => {
    const l = Math.hypot(a, b, d) || 1;
    px.push(x); py.push(y); pz.push(z); nX.push(a / l); nY.push(b / l); nZ.push(d / l); colr.push(...tone); lift.push(up);
    return px.length - 1;
  };
  for (const m of next.keys()) {
    const l = Math.hypot(outX[m], outZ[m]) || 1; const a = outX[m] / l; const b = outZ[m] / l;
    outX[m] = a; outZ[m] = b;
    const t = Math.max(0.06, py[m] - roofY[m]);
    const far = wallOut(m);
    if (far > 0) {
      // the higher roof's eave hangs over this edge: the snow runs on under it, along its own slope, into the wall behind
      // (against a chimney it only fills the crack: on a slope that climbs it would stand up as a spike)
      const chimney = brick[Math.round(gv[m] + (b * 0.2) / c) * W + Math.round(gu[m] + (a * 0.2) / c)] === 1;
      const run = chimney ? Math.min(0.22, far) : far;
      const dy = Math.max(-1.3, Math.min(chimney ? 0 : 1.3, -(nX[m] * a + nZ[m] * b) / Math.max(0.3, nY[m])));
      ring1.set(m, add(px[m] + a * run * 0.4, py[m] + dy * run * 0.4, pz[m] + b * run * 0.4, nX[m], nY[m], nZ[m], [0.86, 0.915, 1], lift[m]));
      ring2.set(m, add(px[m] + a * run, py[m] + dy * run, pz[m] + b * run, nX[m], nY[m], nZ[m], [0.72, 0.81, 0.97], lift[m]));
      continue;
    }
    const droop = 0.05 + 0.17 * noise2(px[m] * 1.7 + 5.2, pz[m] * 1.7 + 9.4) ** 2;
    ring1.set(m, add(px[m] + a * 0.075, py[m] - t * 0.55, pz[m] + b * 0.075, a, 0.32, b, [0.85, 0.91, 1], t * 0.45 + 0.04));
    ring2.set(m, add(px[m] + a * 0.02, py[m] - t - droop, pz[m] + b * 0.02, a * 0.75, -0.55, b * 0.75, [0.6, 0.71, 0.93], 0.02));
    // the top's own rim turns outward, so light rolls over it instead of breaking
    const nx1 = nX[m] + a * 0.55; const ny1 = nY[m]; const nz1 = nZ[m] + b * 0.55; const nl = Math.hypot(nx1, ny1, nz1);
    nX[m] = nx1 / nl; nY[m] = ny1 / nl; nZ[m] = nz1 / nl;
  }
  for (let i = 0; i < open.length; i += 2) {
    const a = open[i]; const b = open[i + 1]; const a1 = ring1.get(a); const b1 = ring1.get(b) ?? a1; const a2 = ring2.get(a); const b2 = ring2.get(b) ?? a2;
    if (a1 === undefined || !ring1.has(b)) continue;
    idx.push(b, a, a1, b, a1, b1, b1, a1, a2, b1, a2, b2);
  }

  yield;

  // 11. the outer edges in order (the string lights hang there): loops of open edges whose outside is air
  // the roof's own edge straight out from a point of the outline (the snow may have slid back from it), null = no air there
  const edgeAt = new Map();
  const airOut = (m) => {
    if (edgeAt.has(m)) return edgeAt.get(m) !== null;
    let last = roofY[m]; let d = 0; let hit = null;
    for (; d <= 0.95; d += c * 0.5) {
      const i = Math.round(gu[m] + (outX[m] * d) / c); const j = Math.round(gv[m] + (outZ[m] * d) / c);
      const h = i < 0 || j < 0 || i >= W || j >= D ? -1e3 : H[j * W + i];
      if (Math.abs(h - last) < jump) { last = h; continue; }
      if (h < last) {                                    // over the edge: it must be a real drop a hand further out too
        const i2 = Math.round(gu[m] + (outX[m] * (d + 0.3)) / c); const j2 = Math.round(gv[m] + (outZ[m] * (d + 0.3)) / c);
        const h2 = i2 < 0 || j2 < 0 || i2 >= W || j2 >= D ? -1e3 : H[j2 * W + i2];
        if (Math.max(h, h2) < last - 0.9) hit = [d, last];
      }
      break;
    }
    edgeAt.set(m, hit);
    return hit !== null;
  };
  /** Where the string hangs: at the roof's edge, just under it (under the snow's lip where that hangs over). */
  const hang = (m) => { const [d, y] = edgeAt.get(m); const o = Math.max(0.1, d); return [px[m] + outX[m] * o, y - 0.1, pz[m] + outZ[m] * o]; };
  const eaves = []; const done = new Set();
  // start each run where the previous edge is not air, so a run is never cut in two
  const prev = new Map(); for (const [a, b] of next) prev.set(b, a);
  const starts = [...next.keys()].filter((m) => airOut(m) && !(prev.has(m) && airOut(prev.get(m))));
  for (const m0 of [...starts, ...next.keys()]) {
    if (done.has(m0) || !airOut(m0)) continue;
    const run = [];
    for (let m = m0; m !== undefined && !done.has(m) && airOut(m); m = next.get(m)) { done.add(m); run.push(hang(m)); }
    if (run.length > 2 && next.get([...done].at(-1)) === m0) run.push([...run[0]]);
    if (run.length > 1 && roofY[m0] > 1.5) eaves.push(run);
  }

  const n = px.length;
  const position = new Float32Array(n * 3); const normal = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { position[i * 3] = px[i]; position[i * 3 + 1] = py[i]; position[i * 3 + 2] = pz[i]; normal[i * 3] = nX[i]; normal[i * 3 + 1] = nY[i]; normal[i * 3 + 2] = nZ[i]; }
  return { position, normal, color: Float32Array.from(colr), lift: Float32Array.from(lift), index: n > 65535 ? Uint32Array.from(idx) : Uint16Array.from(idx), eaves, tris: idx.length / 3 };
}

/** One cap in one go (tests, tools). */
export function snowCap(geo, opts) {
  const g = capSteps(geo, opts);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/** The BufferGeometry of a cap's arrays. */
export function capGeometry(cap) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(cap.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(cap.normal, 3));
  g.setAttribute('color', new THREE.BufferAttribute(cap.color, 3));
  g.setAttribute('aLift', new THREE.BufferAttribute(cap.lift, 1));
  g.setIndex(new THREE.BufferAttribute(cap.index, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Which model wears a cap (its key, the far twin's too: one cap per building, so a zoom never swaps its snow), or null:
 *  parts that move (doors, sails, a sprinkler's head), fences, props, water and the greenhouse's frame carry none. Pure. */
export function capKeyOf(key) {
  if (key === 'hh:hh-yard-site-3') return key;       // the village piece on the yard, once it has a roof (yard-view.js)
  if (typeof key !== 'string' || !/^(building|home|decor|landmark):/.test(key)) return null;
  const k = key.endsWith(':far') ? key.slice(0, -4) : key;
  if (k.startsWith('home:duck_pond')) return k;        // the duck house on its bank
  if (/:(door\d+|sails|spin|glass|post|rail)$/.test(k) || /(fence|greenhouse|bunting|mailbox|pond|fountain|maze|star_lanterns|light_string|ice_rink|mud_bath|snow|sleigh|holiday_tree|hot_air_balloon)/.test(k)) return null;
  return k;
}

/** The snow's material: the game's Lambert look, the same shadow lookup as the roofs below, and the grow-in (instance alpha). */
export function capMaterial() {
  const mat = models.createMaterial();
  mat.name = 'snowcap';
  addShaderPatch(mat, 'hh-shadow2', cheapShadows, shadowKernelKey);
  addShaderPatch(mat, 'hh-terminator', terminatorShadows, 'v1');
  addShaderPatch(mat, 'hh-snowcap', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLift;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #if defined( USE_BATCHING ) && defined( USE_BATCHING_COLOR )
          transformed.y -= aLift * ( 1.0 - getBatchingColor( getIndirectIndex( gl_DrawID ) ).a );
        #endif`);
  }, 'v1');
  return mat;
}

const SETTLE_S = 0.9;
const outCubic = (t) => 1 - (1 - t) ** 3;

/** The farm's snow: one batch that follows the statics (see the header). */
export function createSnowCaps({ statics, material, geometryFor, budgetMs = 2, clock = () => performance.now() }) {
  // big enough for a grown farm's snow from the start: a buffer that grows in mid-play is a hitch
  const batch = createBatch({ name: 'snowcaps', material, instances: 128, vertices: 1 << 15, indices: 1 << 17, castShadow: false, receiveShadow: true });
  batch.mesh.visible = false;
  // one nothing-instance: the batch has its geometry and its instance colours from the start, so the boot's shader warm-up
  // compiles the program the first real cap needs
  const none = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aLift', 1]]) none.setAttribute(name, new THREE.BufferAttribute(new Float32Array(3 * size), size));
  none.setIndex([0, 1, 2]); none.computeBoundingBox(); none.computeBoundingSphere();
  batch.define('snow:none', none);
  batch.setColor(batch.add('snow:none', new THREE.Matrix4().makeTranslation(0, -50, 0)), new THREE.Vector4(1, 1, 1, 1));
  const live = new Map();                        // statics handle -> { cap, twin, m, hidden, t0, white }
  const caps = new Map();                        // cap key -> { state: 'ready' | 'none', eaves } once built
  const settling = new Set();                    // handles growing in
  const fns = new Set();
  const grow = new THREE.Vector4(1, 1, 1, 1);
  const m4 = new THREE.Matrix4();
  let job = null;                                // { key, steps } the cap being built
  let motion = 'full';
  let on = false;
  let stuckAt = -1;                              // nothing buildable at this many live entries: do not look again
  let rev = 0;                                   // bumps with every add / key / swap
  let built = 0; let builtMs = 0; let lastT = 0;
  let rush = null;                               // { vis, done, until }: the boot curtain waits for the roofs in view
  const changed = () => { for (const fn of fns) fn(); };

  /** How white a roof is painted while its blanket is on its way (1) and coming up (1 .. 0). Colour only: no change of the
   *  batch for its listeners (the shadows stay). */
  const paint = new THREE.Vector4();
  function white(h, e, k) {
    if ((e.white || 0) === k) return;
    e.white = k;
    statics.mesh.getColorAt(h, paint);
    paint.w = 1 + k;
    statics.mesh.setColorAt(h, paint);
  }
  function show(h, e, t) {
    const c = e.cap && caps.get(e.cap);
    if (!c) { white(h, e, 1); return; }
    if (c.state !== 'ready' || e.twin !== undefined) { if (c.state !== 'ready') white(h, e, 0); return; }
    e.twin = batch.add(e.cap, e.m);
    if (e.hidden) batch.setVisible(e.twin, false);
    if (motion !== 'still' && t !== null && !rush) { e.t0 = t; settling.add(h); batch.setColor(e.twin, grow.set(1, 1, 1, 0)); } else { batch.setColor(e.twin, grow.set(1, 1, 1, 1)); white(h, e, 0); }
    changed();
  }
  function drop(h, e) {
    white(h, e, 0);
    if (e.twin !== undefined) { batch.remove(e.twin); e.twin = undefined; settling.delete(h); changed(); }
  }

  // follow the statics (wrapped in place, like instancing.js mirrorBatch)
  const { add, setKey, setMatrix, setMatrixOwn, setVisible, remove } = statics;
  statics.add = (key, m, c) => {
    const h = add(key, m, c);
    const cap = capKeyOf(key);
    if (cap) { const e = { cap, m: (m || m4.identity()).clone(), hidden: false }; live.set(h, e); rev++; if (on) show(h, e, null); }
    return h;
  };
  statics.setKey = (h, key) => {
    setKey(h, key);
    const cap = capKeyOf(key);
    const e = live.get(h);
    if (e && e.cap === cap) return;
    rev++;
    if (e) { drop(h, e); if (!cap) { live.delete(h); return; } e.cap = cap; if (on) show(h, e, null); return; }
    if (cap) { statics.getMatrix(h, m4); const n = { cap, m: m4.clone(), hidden: false }; live.set(h, n); if (on) show(h, n, null); }
  };
  const follow = (h, m) => { const e = live.get(h); if (!e) return; e.m.copy(m); if (e.twin !== undefined) { batch.setMatrix(e.twin, m); changed(); } };
  statics.setMatrix = (h, m) => { setMatrix(h, m); follow(h, m); };
  if (setMatrixOwn) statics.setMatrixOwn = (h, m) => { setMatrixOwn(h, m); follow(h, m); };
  statics.setVisible = (h, v) => { setVisible(h, v); const e = live.get(h); if (e) { e.hidden = !v; if (e.twin !== undefined) { batch.setVisible(e.twin, v); changed(); } } };
  statics.remove = (h) => { const e = live.get(h); if (e) { drop(h, e); live.delete(h); } remove(h); };
  statics.onSwap(() => { rev++; });

  const pendingIn = (vis) => { for (const e of live.values()) if (!caps.has(e.cap) && vis(e.m.elements[12], e.m.elements[14])) return true; return false; };
  /** The next cap to build: the one whose nearest building stands closest to the view; only from a real model. */
  function pick(focus) {
    let best = null; let bd = Infinity;
    for (const e of live.values()) {
      if (caps.has(e.cap)) continue;
      const d = focus ? (e.m.elements[12] - focus.x) ** 2 + (e.m.elements[14] - focus.z) ** 2 : 0;
      if (d < bd && geometryFor(e.cap)) { bd = d; best = e.cap; }
    }
    return best;
  }

  const api = {
    get mesh() { return batch.mesh; },
    batch,
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    setMotion(m) { motion = m; },
    /** Per frame: `winter` shows the snow and builds what is missing; `t` seconds. Returns 1 while there is more to do. */
    update(winter, t, focus = null) {
      if (winter !== on) {
        on = winter;
        batch.mesh.visible = on;
        for (const [h, e] of live) if (on) show(h, e, t); else white(h, e, 0);
        changed();
      }
      if (!on) { lastT = t; if (rush) { rush.done(); rush = null; } return 0; }
      let want = 0;
      if (job || stuckAt !== rev) {
        // about an eighth of the frame: 2 ms at 60 fps, up to 6 ms at the calm rates
        const ms = rush ? 14 : Math.min(6, Math.max(budgetMs, (t - lastT) * 125));
        const t0 = clock();
        while (clock() - t0 < ms) {
          if (!job) {
            const key = pick(focus);
            if (!key) { stuckAt = rev; break; }
            job = { key, steps: capSteps(geometryFor(key)) };
          }
          const r = job.steps.next();
          if (!r.done) continue;
          const cap = r.value;
          caps.set(job.key, { state: cap ? 'ready' : 'none', eaves: cap ? cap.eaves : [] });
          if (cap) { batch.define(job.key, capGeometry(cap)); built++; }
          for (const [h, e] of live) if (e.cap === job.key) show(h, e, t);
          job = null;
        }
        builtMs += clock() - t0;
        want = job || stuckAt !== rev ? 1 : 0;
      }
      if (settling.size) {
        want = 1;
        for (const h of settling) {
          const e = live.get(h);
          const k = e && e.twin !== undefined ? Math.min(1, (t - e.t0) / SETTLE_S) : 1;
          if (e && e.twin !== undefined) { batch.setColor(e.twin, grow.set(1, 1, 1, outCubic(Math.max(0, k)))); white(h, e, 1 - Math.max(0, k)); }
          if (k >= 1) settling.delete(h);
        }
      }
      if (rush && (!want || clock() > rush.until || !pendingIn(rush.vis))) { rush.done(); rush = null; }
      lastT = t;
      return want;
    },
    /** Under the boot curtain: build faster and without the settle; resolves once every roof in view (`vis(x, z)`) has its
     *  snow, or after `ms` (outside winter at once). `drive`: no frames run under the curtain (view.init `covered`), so it
     *  takes its own turns, a task each: what arrives meanwhile is handled between two. */
    ready(vis, { ms = 900, drive = false } = {}) {
      if (!on || !pendingIn(vis)) return Promise.resolve();
      const step = () => { if (!rush) return; api.update(on, lastT); if (rush) setTimeout(step, 0); };
      return new Promise((done) => { rush = { vis, done, until: clock() + ms }; setTimeout(done, ms + 200); if (drive) step(); });
    },
    /** Every shown building's outer roof edges in world metres: [{ h, key, m, runs }] (the string lights). */
    eaves() {
      const out = [];
      for (const [h, e] of live) { const c = caps.get(e.cap); if (e.twin !== undefined && !e.hidden && c.eaves.length) out.push({ h, key: e.cap, m: e.m, runs: c.eaves }); }
      return out;
    },
    stats() { return { built, ms: builtMs, shown: batch.count, waiting: job ? 1 : 0, ...batch.stats() }; },
  };
  return api;
}
