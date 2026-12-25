// How a pen of animals fits together (v2, life lane; glitches 7 and 8): bodies that keep out of each other, where each
// one sleeps, and how it lies down. Pure: no THREE objects, no clock of its own (test/life.herd.test.js). Used by
// render/animals-view.js.
//
//   bodyGap(a, b) -> metres between two bodies (negative: one stands inside the other)
//   fitBody(x, z, face, L, rect, margin)    one long body inside its yard
//   packBodies(list, avoid, rect, rounds?)   move the bodies of one pen apart, clear of the trough and inside the fence
//   turnAlong(p, spot, k), shuffle(p, bed, full)   a walk in a shallow yard goes along it, in a crowded one it is short
//   bedSpots(rect, bodies) -> [{ x, z, face }]   one place to sleep per body: side by side in rows, never on each other
//   lieOf(def, baby), lieDrop(how, k)                how a species lies down: its legs fold under it (the shader is LIE_GLSL)
//
// A body is a capsule: a line of half-length `h` along `face` (0 = +z) with half-width `w` round it; `L` is half its whole
// length. V1 used one circle per animal and then pushed the long ones back inside the fence, which put eight pigs into
// each other again: over 3600 random moments of a full pig pen, 4.4 pairs stood more than 5 cm inside each other at a
// time (the worst pair half a metre); with this, 0.2 pairs (.scratch/v2-life/pack.mjs).
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const out = { d: 0, x: 0, z: 0 };

/**
 * Keep a long body inside its yard (RD-19, QA wave 2: a horse's muzzle in the stable wall, its rump through the
 * fence): the yard rect bounds the animal's CENTRE, so a body of half-length L facing across a shallow yard pokes
 * out. Turn the facing to the nearest direction whose muzzle and rump stay within the rect + `margin`, and slide the
 * centre in along that axis. Pure: (x, z, face, L, [x0, z0, x1, z1], margin) -> { x, z, face }.
 */
export function fitBody(x, z, face, L, rect, margin = 0.25) {
  const [x0, z0, x1, z1] = rect;
  const room = (f) => (x1 - x0 + 2 * margin >= 2 * Math.abs(Math.sin(f)) * L - 1e-9) && (z1 - z0 + 2 * margin >= 2 * Math.abs(Math.cos(f)) * L - 1e-9);
  let f = face;
  // the yard is too shallow for this heading: turn along its long side (the nearest of the two directions)
  if (!room(f)) {
    const longX = x1 - x0 >= z1 - z0;
    const opts = longX ? [Math.PI / 2, -Math.PI / 2] : [0, Math.PI];
    const off = (c) => Math.abs(Math.atan2(Math.sin(c - face), Math.cos(c - face)));
    f = off(opts[0]) <= off(opts[1]) ? opts[0] : opts[1];
  }
  // then slide the centre in so the muzzle and the rump stay inside
  const ex = Math.abs(Math.sin(f)) * L; const ez = Math.abs(Math.cos(f)) * L;
  const nx = Math.min(x1 + margin - ex, Math.max(x0 - margin + ex, x));
  const nz = Math.min(z1 + margin - ez, Math.max(z0 - margin + ez, z));
  return { x: nx, z: nz, face: f };
}

/** The shortest way from body b's middle line to body a's: out.d metres along (out.x, out.z). */
function lineGap(a, b) {
  const ax = a.s; const az = a.c; const bx = b.s; const bz = b.c;
  const rx = a.x - b.x; const rz = a.z - b.z;
  const k = ax * bx + az * bz; const c = ax * rx + az * rz; const f = bx * rx + bz * rz;
  const den = 1 - k * k;
  let s = den > 1e-6 ? clamp((k * f - c) / den, -a.h, a.h) : 0;
  const t = clamp(k * s + f, -b.h, b.h);
  s = clamp(k * t - c, -a.h, a.h);
  const u = clamp(k * s + f, -b.h, b.h);
  out.x = rx + ax * s - bx * u;
  out.z = rz + az * s - bz * u;
  out.d = Math.hypot(out.x, out.z);
  return out;
}

/** Metres between two bodies; below 0 they stand inside each other. Pure. */
export const bodyGap = (a, b) => lineGap(a, b).d - a.w - b.w;

/** A body record ({ x, z, face, s, c: its sine and cosine, w, L, h, free, fixed }) for an animal `size` = [width, length] (metres, drawn size) at x, z facing `face`. */
export function bodyOf(x, z, face, width, length) {
  const w = Math.max(0.05, width / 2);
  const L = Math.max(w, length / 2);
  return { x, z, face, s: Math.sin(face), c: Math.cos(face), w, L, h: Math.max(0, L * 0.95 - w), free: false, fixed: false };
}

/**
 * Move the bodies of one pen ([{ x, z, face, w, L, h, free? }]) apart, out of the `avoid` discs (the trough, the ramp) and
 * inside the fence, all three together for a few rounds: whichever came last used to undo the others. `margin(b)` is how
 * far a body may reach over the rails (fitBody). `free` bodies ignore the discs, `fixed` ones (asleep) stay where they are. Stateless, so both farmers' screens agree. Mutates and returns `list`.
 */
export function packBodies(list, avoid = [], rect = null, { rounds = list.length > 4 ? 12 : 6, margin = () => -0.1, gap = 1.15 } = {}) {
  for (let q = 0; q < rounds; q++) {
    let moved = 0;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (a.fixed && b.fixed) continue;
        const min = (a.w + b.w) * gap;
        const reach = a.h + b.h + min;
        const dx = a.x - b.x; const dz = a.z - b.z;
        if (dx * dx + dz * dz >= reach * reach) continue;
        const g = lineGap(a, b);
        if (g.d >= min) continue;
        const push = min - g.d + 1e-4;
        const ka = a.fixed ? 0 : b.fixed ? 1 : 0.5; const kb = 1 - ka;       // (a sleeper is walked round)
        let ux; let uz;
        if (g.d > 1e-4) { ux = g.x / g.d; uz = g.z / g.d; } else {
          // one across the other: step out sideways of the first, to the side its middle is on already
          ux = a.c; uz = -a.s;
          const side = ux * dx + uz * dz;
          if (side < 0 || (side === 0 && i % 2)) { ux = -ux; uz = -uz; }
        }
        a.x += ux * push * ka; a.z += uz * push * ka; b.x -= ux * push * kb; b.z -= uz * push * kb;
        moved = Math.max(moved, push / 2);
      }
    }
    for (const a of list) {
      if (a.fixed) continue;
      if (!a.free) {                                      // a goat climbing onto the thing the others walk round is free
        for (const c of avoid) {
          const dx = a.x - c.x; const dz = a.z - c.z; const d = Math.hypot(dx, dz); const min = c.r + a.w;
          if (d >= min) continue;
          a.x = c.x + (d > 1e-6 ? dx / d : 0) * min; a.z = c.z + (d > 1e-6 ? dz / d : 1) * min;
          moved = Math.max(moved, min - d);
        }
      }
      if (rect) {
        const m = margin(a);
        // (well inside: nothing to fit)
        if (a.x - a.L < rect[0] - m || a.x + a.L > rect[2] + m || a.z - a.L < rect[1] - m || a.z + a.L > rect[3] + m) {
          const f = fitBody(a.x, a.z, a.face, a.L, rect, m);
          a.x = f.x; a.z = f.z;
          if (f.face !== a.face) { a.face = f.face; a.s = Math.sin(f.face); a.c = Math.cos(f.face); }
        }
      }
    }
    if (moved < 0.004) break;
  }
  return list;
}

/** True when a yard is too shallow for bodies of half-length L to walk across it: they walk along it. Pure. */
export const shallowYard = (rect, L) => Math.min(rect[2] - rect[0], rect[3] - rect[1]) < 4.4 * L;

/** How full a yard is: the bodies' area over the yard's (1: wall to wall). Pure. */
export const crowding = (rect, bodies) => bodies.reduce((n, b) => n + 4 * b.w * b.L, 0) / Math.max(0.1, (rect[2] - rect[0]) * (rect[3] - rect[1]));

/**
 * How far from its own place an animal of a pen may stroll, as a share of its walk (`radius` metres): the free ground round
 * each one, so two neighbours do not walk through each other. 1: a roomy pen, everybody goes everywhere. Pure.
 * (phase 2: 24 sheep in a pen met six at a time, 17 cows four; now hardly ever, whatever the frame rate)
 */
export function ownRoom(rect, bodies, radius) {
  const n = bodies.length;
  if (n < 2 || crowding(rect, bodies) < 0.22) return 1;
  const cell = Math.sqrt(((rect[2] - rect[0]) * (rect[3] - rect[1])) / n);
  const body = bodies.reduce((m, b) => m + Math.sqrt(4 * b.w * b.L), 0) / n;
  return clamp((1.2 * (cell - body)) / Math.max(0.1, radius), 0.12, 1);
}

/** A walk in a crowded pen: near its own place, the more so the less room there is (ownRoom), and turned the way it lies there. */
export function shuffle(p, bed, k) {
  const turn = ((((p.face - bed.face) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return { ...p, x: bed.x + (p.x - bed.x) * k, z: bed.z + (p.z - bed.z) * k, face: bed.face + turn * k };
}

/** A walk pressed along the long side of a shallow yard: the way across counts `k`, and the nose goes with the walk. */
export function turnAlong(p, spot, rect, k = 0.45) {
  const longX = rect[2] - rect[0] >= rect[3] - rect[1];
  const sx = longX ? 1 : k; const sz = longX ? k : 1;
  return { ...p, x: spot.x + (p.x - spot.x) * sx, z: spot.z + (p.z - spot.z) * sz, face: Math.atan2(Math.sin(p.face) * sx, Math.cos(p.face) * sz) };
}

/**
 * Where the bodies of one pen sleep: rows across or along the yard, whichever leaves the most room, each with its own bit
 * of disorder (`rnd(i, salt)` 0..1): nudged in its place, turned a little, some the other way round. Pure.
 */
export function bedSpots(rect, bodies, rnd = () => 0.5) {
  const n = bodies.length;
  if (!n) return [];
  const [x0, z0, x1, z1] = rect;
  const W = x1 - x0; const D = z1 - z0;
  const bw = Math.max(...bodies.map((b) => b.w)) * 2; const bl = Math.max(...bodies.map((b) => b.L)) * 2;
  let best = null;
  for (const along of [true, false]) {                    // along: noses along x
    const cw = along ? bl : bw; const cd = along ? bw : bl;
    for (let rows = 1; rows <= n; rows++) {
      const cols = Math.ceil(n / rows);
      // the tighter of the two directions decides: free metres per animal, across and along
      const room = Math.min(W / cols - cw, D / rows - cd);
      if (!best || room > best.room + 1e-9) best = { room, along, rows, cols };
    }
  }
  const { along, rows, cols } = best;
  const sx = Math.max(0, W / cols - (along ? bl : bw)); const sz = Math.max(0, D / rows - (along ? bw : bl));
  return bodies.map((b, i) => {
    const c = i % cols; const r = Math.floor(i / cols);
    const inRow = r === rows - 1 ? n - cols * (rows - 1) : cols;
    const x = x0 + ((c + 0.5) / Math.max(1, Math.min(cols, inRow))) * W + (rnd(i, 'bx') - 0.5) * Math.min(0.9, sx) * 0.7;
    const z = z0 + ((r + 0.5) / rows) * D + (rnd(i, 'bz') - 0.5) * Math.min(0.9, sz) * 0.7;
    const turn = (rnd(i, 'bt') - 0.5) * 2 * Math.min(0.5, Math.max(0.06, Math.min(sx, sz) / Math.max(0.3, bl)));
    return { x, z, face: (along ? Math.PI / 2 : 0) + (rnd(i, 'bf') < 0.5 ? 0 : Math.PI) + turn };
  });
}

/**
 * How a species lies down: [leg, neck, nod] in metres of its model: the height of the belly over the ground (the legs
 * below it fold away under the body), where the neck begins along z, and how far the head comes down in sleep. A species
 * without an entry stays as it is (a rabbit is modelled sitting, a bee is a bee).
 */
export const LIE = Object.freeze({
  cow: Object.freeze([0.56, 0.4, 0.26]), bison: Object.freeze([0.67, 0.4, 0.2]), pig: Object.freeze([0.27, 0.3, 0.1]),
  sheep: Object.freeze([0.37, 0.2, 0.16]), goat: Object.freeze([0.4, 0.12, 0.2]), horse: Object.freeze([0.74, 0.3, 0.36]),
  alpaca: Object.freeze([0.5, 0.15, 0.22]), chicken: Object.freeze([0.16, 0.02, 0.07]), duck: Object.freeze([0.13, 0.05, 0.09]),
  quail: Object.freeze([0.04, 0.02, 0.05]),
  // the chicks are models of their own, nearly sitting already (the other babies are their parents, smaller)
  'chicken:baby': Object.freeze([0.05, 0.05, 0.06]), 'duck:baby': Object.freeze([0.04, 0.04, 0.05]), 'quail:baby': Object.freeze([0.035, 0.03, 0.04]),
});
/** How this animal lies down (LIE), or null. Pure. */
export const lieOf = (def, baby = false) => (baby && LIE[`${def}:baby`]) || LIE[def] || null;
/** Seconds to lie down or get up. */
export const LIE_S = 1.2;
/** How far the body comes down (model metres) at k = 0 standing .. 1 lying. Pure. */
export const lieDrop = (how, k) => (how ? how[0] * k : 0);
/** Ease 0..1. */
export const ease01 = (k) => { const x = clamp(k, 0, 1); return x * x * (3 - 2 * x); };

/**
 * The vertex work of lying down, on `transformed` in model space (y up, the ground at 0): iLie = [k, leg, neck, nod]; a
 * negative leg leans the other way. The belly comes to rest on the ground, the hind feet lie out to one side and the
 * front ones a little ahead, the body leans over its feet and the chin comes down.
 */
export const LIE_GLSL = /* glsl */`
if ( iLie.x > 0.0 ) {
  float hhSide = sign( iLie.y ); float hhLen = abs( iLie.y ); float hhK = iLie.x;
  float hhUp = clamp( transformed.y / hhLen, 0.0, 1.0 );
  float hhFoot = hhK * ( 1.0 - hhUp ) * hhLen;
  float hhHind = smoothstep( 0.12, -0.12, transformed.z );
  float hhNeck = smoothstep( iLie.z, iLie.z + 0.55, transformed.z ) * smoothstep( hhLen * 0.8, hhLen * 1.3, transformed.y );
  transformed.y -= hhK * ( hhUp * hhLen * ( 1.0 - 0.5 * ( 1.0 - hhUp ) ) + hhNeck * iLie.w );
  float hhLean = hhSide * 0.2 * hhK * hhUp * ( 1.0 - hhNeck );
  vec2 hhXY = transformed.xy;
  transformed.x += hhLean * hhXY.y + hhFoot * ( hhHind * hhSide * 0.75 + ( 1.0 - hhHind ) * sign( hhXY.x ) * 0.12 );
  transformed.y -= hhLean * hhXY.x;
  transformed.z += hhFoot * mix( 0.6, 0.4, hhHind );
}`;
