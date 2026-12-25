// Version 2 (`polish`): life on the empty lawn. Once the weeds are pulled, the farm's free grass was one green sheet half
// a screen wide. It now has drifts of daisies and buttercups, clover, lighter and drier grass, a trodden line here and
// there, and now and then a mole's hills. All of it is flat and small, so nobody takes it for a weed or a rock to clear;
// it keeps off everything that stands on the farm (and one tile round it), and it lies under the snow in winter.
//
// How: one merged geometry per 12 x 12 tiles, vertex colours with alpha (soft edges: an alpha of 0 on the rim), a single
// material, no texture, no shadow of its own. Only the pieces on the screen are drawn (1-4 draw calls), and only a piece
// whose free tiles changed is built again, one a frame.
//
//   createLawnLife({ layer, material, n, tile }) -> { sync(freeAt(tx, tz) -> bool), step(season) -> built one?, setOn(on), stats() }
//   addLawnNight(material)      the moonlight on its colours
//   lawnPiece({ x0, z0, size, tile, freeAt, season }) -> { pos, nor, col, idx }     one piece's geometry as arrays (pure)
import * as THREE from 'three';
import { addShaderPatch } from './models.js';
import { WORLD } from './world-uniforms.js';

const PIECE = 12;                                  // tiles along a piece's side
const CELL = 2.2;                                  // tiles between two patches
const hash = (a, b, c = 0) => {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
// season: 0 spring, 1 summer, 2 autumn (WORLD.uSeason); winter draws nothing
const LOOKS = [
  { fresh: '#A9D45A', dry: '#C6CF6E', deep: '#4F8F38', leaf: ['#6DB04A', '#82C257', '#5B9E40'], petals: ['#FFFDF2', '#FFFDF2', '#FFC9DA'], heart: '#F7C93A', butter: ['#FFDD55', '#FFE88A'], heads: ['#FFF6EE', '#F6BBD2'], much: 1 },
  { fresh: '#93BE4C', dry: '#C2B95E', deep: '#3C6E2C', leaf: ['#568F38', '#6BA546', '#487F31'], petals: ['#FFFBEC', '#FFFBEC', '#FFF3D2'], heart: '#F4BE32', butter: ['#FFD23F', '#FFE17A'], heads: ['#FBF3E6', '#EFB0C8'], much: 0.92 },
  { fresh: '#B9B252', dry: '#C9A554', deep: '#6E6A30', leaf: ['#7C8A3A', '#93973F', '#6B7A34'], petals: ['#F6E9CF', '#F1DDBB', '#E9C6A8'], heart: '#C98F2C', butter: ['#E8A23C', '#D97B34'], heads: ['#E9D8BE', '#D9A58E'], much: 0.6 },
].map((l) => ({ much: l.much, ...Object.fromEntries(Object.entries(l).filter(([k]) => k !== 'much').map(([k, v]) => [k, Array.isArray(v) ? v.map(lin) : lin(v)])) }));
const EARTH = ['#76603A', '#8C7348', '#A28A5A'].map(lin);      // (dry and pale: a dark heap on green reads as droppings)
const TROD = lin('#BFA768');

/** The arrays of one piece. `freeAt(tx, tz)`: owned lawn with nothing on it. Pure (the same on every screen). */
export function lawnPiece({ x0, z0, size = PIECE, tile = 2, freeAt, season = 1 }) {
  const P = []; const N = []; const C = []; const I = [];
  const look = LOOKS[Math.max(0, Math.min(2, Math.round(season)))];
  const free = (x, z) => freeAt(Math.floor(x / tile), Math.floor(z / tile));
  const vert = (x, y, z, c, a, nx = 0, ny = 1, nz = 0) => { P.push(x, y, z); N.push(nx, ny, nz); C.push(c[0], c[1], c[2], a); return P.length / 3 - 1; };
  /** A soft blob of colour: a fan of two rings, its outline never the same; it thins out where something stands. */
  const wash = (cx, cz, r, c, a, s) => {
    const n = 11; const mid = vert(cx, 0.02, cz, c, a); const ring = [];
    for (let i = 0; i < n; i++) {
      const t = ((i + hash(s, i, 1) * 0.6) / n) * Math.PI * 2; const rr = r * (0.62 + hash(s, i, 2) * 0.62);
      const ax = cx + Math.cos(t) * rr * 0.6; const az = cz + Math.sin(t) * rr * 0.6;
      ring.push([vert(ax, 0.02, az, c, free(ax, az) ? a * 0.8 : 0), vert(cx + Math.cos(t) * rr, 0.02, cz + Math.sin(t) * rr, c, 0)]);
    }
    for (let i = 0; i < n; i++) {
      const [a0, b0] = ring[i]; const [a1, b1] = ring[(i + 1) % n];
      I.push(mid, a1, a0, a0, a1, b0, b0, a1, b1);
    }
  };
  /** One small flower lying open: petals round a heart. */
  const bloom = (x, z, r, c, heart, s) => {
    const y = 0.05 + hash(s, 7) * 0.03; const m = vert(x, y + 0.01, z, heart, 1); const t0 = hash(s, 8) * 6.28; const at = [];
    for (let k = 0; k < 5; k++) { const t = t0 + (k / 5) * Math.PI * 2; at.push(vert(x + Math.cos(t) * r, y, z + Math.sin(t) * r, c, 1)); }
    for (let k = 0; k < 5; k++) I.push(m, at[(k + 1) % 5], at[k]);
  };
  const leaf = (x, z, r, c, s) => {
    const t = hash(s, 9) * 6.28; const u = Math.cos(t) * r; const v = Math.sin(t) * r; const y = 0.03 + hash(s, 3) * 0.02;
    const a = vert(x - u, y, z - v, c, 1); const b = vert(x + v * 0.62, y, z - u * 0.62, c, 1); const d = vert(x + u, y, z + v, c, 1); const e = vert(x - v * 0.62, y, z + u * 0.62, c, 1);
    I.push(a, d, b, a, e, d);
  };
  /** Scatter `n` things over a blob of radius r, thicker in the middle. */
  const scatter = (cx, cz, r, n, s, put) => {
    for (let i = 0; i < n; i++) {
      const t = hash(s, i, 11) * Math.PI * 2; const d = r * Math.pow(hash(s, i, 12), 0.62) * (0.72 + 0.4 * Math.sin(t * 2 + s % 7));
      const x = cx + Math.cos(t) * d; const z = cz + Math.sin(t) * d;
      if (free(x, z)) put(x, z, hash(s, i, 13), s * 31 + i);
    }
  };
  const mound = (cx, cz, r, h, s) => {
    // (a heap of loose earth: the last ring is only a spill of it, thin and ragged, over the grass)
    const n = 9; const top = vert(cx, h, cz, EARTH[2], 1); const rings = [[], [], []];
    for (let j = 0; j < 3; j++) for (let i = 0; i < n; i++) {
      const t = ((i + j * 0.5) / n) * Math.PI * 2; const rr = r * [0.4, 0.85, 1.5][j] * (0.82 + hash(s, i, 20 + j) * 0.36);
      rings[j].push(vert(cx + Math.cos(t) * rr, [h * 0.78, h * 0.2, 0.02][j], cz + Math.sin(t) * rr, EARTH[j ? 0 : 1], j === 2 ? 0 : 1, Math.cos(t) * [0.4, 0.62, 0][j], 0.8, Math.sin(t) * [0.4, 0.62, 0][j]));
    }
    for (let i = 0; i < n; i++) {
      const k = (i + 1) % n;
      for (let j = 1; j >= 0; j--) I.push(rings[j][i], rings[j][k], rings[j + 1][i], rings[j][k], rings[j + 1][k], rings[j + 1][i]);
      I.push(top, rings[0][k], rings[0][i]);
    }
  };

  // the trodden line: one bend across a piece, thin grass where feet went (behind the flowers)
  const s0 = Math.floor(hash(x0, z0, 77) * 1e6);
  if (hash(s0, 1) < 0.75) {
    const W = size * tile; let x = x0 * tile + (0.15 + 0.7 * hash(s0, 2)) * W; let z = z0 * tile + (0.15 + 0.7 * hash(s0, 3)) * W;
    let dir = hash(s0, 4) * Math.PI * 2; const bend = (hash(s0, 5) - 0.5) * 0.3; const n = 9 + Math.floor(hash(s0, 6) * 6); let prev = null;
    for (let i = 0; i <= n; i++) {
      const k = Math.sin((Math.PI * i) / n); const w = (0.24 + 0.14 * hash(s0, i, 7)) * (0.5 + 0.5 * k);
      const ux = -Math.sin(dir); const uz = Math.cos(dir); const a = free(x, z) ? 0.5 * Math.min(1, k * 2.4) : 0;
      const row = [vert(x + ux * w * 1.9, 0.015, z + uz * w * 1.9, TROD, 0), vert(x + ux * w * 0.5, 0.015, z + uz * w * 0.5, TROD, a), vert(x - ux * w * 0.5, 0.015, z - uz * w * 0.5, TROD, a), vert(x - ux * w * 1.9, 0.015, z - uz * w * 1.9, TROD, 0)];
      if (prev) for (let q = 0; q < 3; q++) I.push(prev[q], row[q + 1], prev[q + 1], prev[q], row[q], row[q + 1]);
      prev = row; dir += bend + (hash(s0, i, 8) - 0.5) * 0.35; x += Math.cos(dir) * 0.72; z += Math.sin(dir) * 0.72;
    }
  }
  const late = [];                                // what grows is drawn over what lies
  for (let gz = Math.ceil(z0 / CELL); gz * CELL < z0 + size; gz++) for (let gx = Math.ceil(x0 / CELL); gx * CELL < x0 + size; gx++) {
    const s = Math.floor(hash(gx, gz, 5) * 1e6);
    const tx = gx * CELL + (hash(s, 1) - 0.5) * 1.8; const tz = gz * CELL + (hash(s, 2) - 0.5) * 1.8;
    const fx = Math.floor(tx); const fz = Math.floor(tz);
    // a tile in from everything that stands there
    if (!freeAt(fx, fz) || !freeAt(fx + 1, fz) || !freeAt(fx - 1, fz) || !freeAt(fx, fz + 1) || !freeAt(fx, fz - 1)) continue;
    const cx = tx * tile; const cz = tz * tile; const r = hash(s, 3); const big = 1.05 + hash(s, 4) * 0.75; const few = look.much;
    if (r < 0.3) {
      wash(cx, cz, 1.7 * big, look.fresh, 0.5, s);
      late.push(() => scatter(cx, cz, 1.25 * big, Math.round((15 + 12 * hash(s, 6)) * few * big), s, (x, z, q, i) => bloom(x, z, 0.115 + q * 0.055, look.petals[Math.floor(q * 2.99)], look.heart, i)));
    } else if (r < 0.52) {
      wash(cx, cz, 1.35 * big, look.deep, 0.4, s);
      late.push(() => {
        scatter(cx, cz, 1.05 * big, Math.round(32 * big), s, (x, z, q, i) => leaf(x, z, 0.1 + q * 0.055, look.leaf[Math.floor(q * 2.99)], i));
        scatter(cx, cz, 0.95 * big, Math.round(11 * few * big), s + 5, (x, z, q, i) => bloom(x, z, 0.1 + q * 0.035, look.heads[q < 0.6 ? 0 : 1], look.heads[1], i));
      });
    } else if (r < 0.64) {
      wash(cx, cz, 1.5 * big, look.dry, 0.42, s);
      late.push(() => scatter(cx, cz, 1.1 * big, Math.round(18 * few * big), s, (x, z, q, i) => bloom(x, z, 0.1 + q * 0.05, look.butter[q < 0.6 ? 0 : 1], look.heart, i)));
    } else if (r < 0.68) {
      // the mole came up twice on its way
      const t = hash(s, 6) * Math.PI * 2; const n = 2;
      late.push(() => { for (let i = 0; i < n; i++) { const x = cx + Math.cos(t + i * 0.3) * i * 0.85; const z = cz + Math.sin(t + i * 0.3) * i * 0.85; if (free(x, z)) mound(x, z, 0.36 - i * 0.08, 0.15 - i * 0.03, s + i); } });
    } else if (r < 0.9) wash(cx, cz, 2 * big, hash(s, 8) < 0.5 ? look.dry : look.fresh, 0.34, s);
  }
  for (const f of late) f();
  return { pos: P, nor: N, col: C, idx: I };
}

/** Under the moon the ground turns blue and quiet (ground.js); what lies on it goes along, and the tints of the grass all but fade. */
export function addLawnNight(material) {
  addShaderPatch(material, 'hh-lawnnight', (shader) => {
    shader.uniforms.uNight = WORLD.uNight;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        if ( uNight > 0.01 ) {
          diffuseColor.rgb = mix( diffuseColor.rgb, dot( diffuseColor.rgb, vec3( 0.3, 0.55, 0.15 ) ) * vec3( 0.72, 0.95, 1.3 ) + vec3( 0.014, 0.02, 0.034 ), uNight * 0.7 );
          diffuseColor.a *= 1.0 - uNight * 0.65 * ( 1.0 - smoothstep( 0.6, 0.95, diffuseColor.a ) );
        }`);
  }, 'v1');
  return material;
}

export function createLawnLife({ layer, material, n = 64, tile = 2 }) {
  const across = Math.ceil(n / PIECE);
  const pieces = Array.from({ length: across * across }, (_, i) => ({ x0: (i % across) * PIECE, z0: Math.floor(i / across) * PIECE, sig: -1, want: 0, mesh: null, tris: 0 }));
  const free = new Uint8Array(n * n);
  const freeAt = (x, z) => x >= 0 && z >= 0 && x < n && z < n && free[z * n + x] === 1;
  let on = true; let season = -1;
  function build(p) {
    p.sig = p.want;
    const g = lawnPiece({ x0: p.x0, z0: p.z0, tile, freeAt, season });
    p.tris = g.idx.length / 3;
    if (p.mesh) { p.mesh.geometry.dispose(); if (!p.tris) { layer.remove(p.mesh); p.mesh = null; } }
    if (!p.tris) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 4));
    geo.setIndex(g.idx);
    geo.computeBoundingSphere();
    if (!p.mesh) {
      p.mesh = new THREE.Mesh(geo, material);
      p.mesh.name = 'lawn-life'; p.mesh.receiveShadow = true; p.mesh.matrixAutoUpdate = false; p.mesh.renderOrder = -1;      // (the first of the see-through things: it lies on the ground)
      layer.add(p.mesh);
    } else p.mesh.geometry = geo;
    p.mesh.visible = on && season < 2.75;
  }
  return {
    /** The farm changed: which tiles are free lawn now. The pieces that differ are built again by step(). */
    sync(isFree) {
      for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) free[z * n + x] = isFree(x, z) ? 1 : 0;
      for (const p of pieces) {
        let h = 17; let any = 0;
        // (a patch reaches over the piece's edge by two tiles)
        for (let z = p.z0 - 2; z < p.z0 + PIECE + 2; z++) for (let x = p.x0 - 2; x < p.x0 + PIECE + 2; x++) { const f = freeAt(x, z) ? 1 : 0; any |= f; h = (Math.imul(h, 31) + f) | 0; }
        p.want = any ? h : 0;
      }
    },
    /** One piece a frame; true when it built one (draw it, and come again). */
    step(s) {
      const k = Math.max(0, Math.min(3, Math.round(s)));
      if (k !== season) {
        season = k;
        for (const p of pieces) { if (k < 3) p.sig = -1; if (p.mesh) p.mesh.visible = on && k < 3; }
      }
      if (season === 3 || !on) return false;
      const one = pieces.find((p) => p.sig !== p.want && (p.want || p.mesh));
      if (one) build(one);
      return Boolean(one);
    },
    setOn(v) { if (on === v) return; on = v; for (const p of pieces) if (p.mesh) p.mesh.visible = on && season < 3; },
    stats: () => ({ pieces: pieces.filter((p) => p.mesh).length, tris: pieces.reduce((a, p) => a + (p.mesh ? p.tris : 0), 0) }),
  };
}
