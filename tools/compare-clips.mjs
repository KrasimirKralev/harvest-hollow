#!/usr/bin/env node
// Do two builds of an animated model move alike? Every clip of both files is played, posed at the same moments and
// compared: the joints' world positions and every skinned vertex, in millimetres of the finished model. The check for any
// change to how tools/build-assets.mjs writes clips (pruning, resampling, quantising, dropping joints): a still picture
// says nothing about motion.
//
//   node tools/compare-clips.mjs <old.glb> <new.glb> [--steps 24] [--max-mm 5] [--ignore <regex over joint names>]
//   node tools/compare-clips.mjs --rev <git rev> [--dir public/assets/models] [--max-mm 5]    every animated model of
//                                                       the tree against the same file at a git revision
// Exit code 1 when a clip, a mesh or an attribute is missing, a duration differs or a vertex strays further than --max-mm.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const STEPS = Number(opt('steps', 24));
const MAX_MM = Number(opt('max-mm', 5));
const IGNORE = opt('ignore') ? new RegExp(opt('ignore')) : null;
globalThis.self ??= globalThis;

const parse = (buf) => new Promise((res, rej) => {
  const l = new GLTFLoader();
  l.setMeshoptDecoder(MeshoptDecoder);
  l.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej);
});

function posed(gltf, name, t) {
  const clip = gltf.animations.find((c) => c.name === name);
  gltf.scene.traverse((o) => { if (o.userData.rest) { o.position.copy(o.userData.rest.p); o.quaternion.copy(o.userData.rest.q); o.scale.copy(o.userData.rest.s); }
    else o.userData.rest = { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }; });
  const mixer = new THREE.AnimationMixer(gltf.scene);
  mixer.clipAction(clip).play();
  mixer.setTime(t);
  gltf.scene.updateMatrixWorld(true);
  const joints = new Map(); const verts = [];
  const v = new THREE.Vector3();
  gltf.scene.traverse((o) => {
    if (o.isBone) joints.set(o.name, new THREE.Vector3().setFromMatrixPosition(o.matrixWorld));
    if (!o.isSkinnedMesh) return;
    const n = o.geometry.getAttribute('position').count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); a[i * 3] = v.x; a[i * 3 + 1] = v.y; a[i * 3 + 2] = v.z; }
    verts.push(a);
  });
  mixer.stopAllAction();
  return { joints, verts };
}

/** Nearest distance from every point of `a` to the set `b` when the builds order (or count) their vertices differently. */
function nearest(a, b) {
  const cell = 0.03; const grid = new Map();
  const k = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < b.length; i += 3) { const id = k(b[i], b[i + 1], b[i + 2]); (grid.get(id) ?? grid.set(id, []).get(id)).push(i); }
  let worst = 0;
  for (let i = 0; i < a.length; i += 3) {
    let best = Infinity;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const j of grid.get(k(a[i] + dx * cell, a[i + 1] + dy * cell, a[i + 2] + dz * cell)) ?? []) best = Math.min(best, Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2]));
    }
    worst = Math.max(worst, best === Infinity ? cell : best);
  }
  return worst;
}

const attrs = (g) => { const out = []; g.scene.traverse((o) => { if (o.isMesh) out.push(`${o.userData.key ?? o.name}:${Object.keys(o.geometry.attributes).sort().join('+')}`); }); return out.sort().join(' '); };

export async function compare(a, b) {
  const [A, B] = [await parse(a), await parse(b)];
  const problems = [];
  if (attrs(A) !== attrs(B)) problems.push(`meshes or attributes differ: ${attrs(A)} | ${attrs(B)}`);
  const names = A.animations.map((c) => c.name);
  if (names.slice().sort().join() !== B.animations.map((c) => c.name).sort().join()) problems.push(`clips differ: ${names} | ${B.animations.map((c) => c.name)}`);
  let joint = 0; let vert = 0; let at = '';
  for (const name of names) {
    const ca = A.animations.find((c) => c.name === name); const cb = B.animations.find((c) => c.name === name);
    if (!cb) continue;
    if (Math.abs(ca.duration - cb.duration) > 0.002) problems.push(`${name}: ${ca.duration.toFixed(3)} s | ${cb.duration.toFixed(3)} s`);
    for (let i = 0; i < STEPS; i++) {
      const t = (ca.duration * (i + 0.37)) / STEPS;
      const [pa, pb] = [posed(A, name, t), posed(B, name, t)];
      for (const [jn, p] of pa.joints) { const q = pb.joints.get(jn); if (q && !IGNORE?.test(jn)) joint = Math.max(joint, p.distanceTo(q)); }
      pa.verts.forEach((va, m) => {
        const vb = pb.verts[m];
        if (!vb) return;
        let w = 0;
        if (va.length === vb.length) for (let j = 0; j < va.length; j += 3) w = Math.max(w, Math.hypot(va[j] - vb[j], va[j + 1] - vb[j + 1], va[j + 2] - vb[j + 2]));
        if (va.length !== vb.length || w > MAX_MM / 1000) w = Math.max(nearest(va, vb), nearest(vb, va));
        if (w > vert) { vert = w; at = `${name} at ${t.toFixed(2)} s`; }
      });
    }
  }
  if (vert * 1000 > MAX_MM) problems.push(`a vertex strays ${(vert * 1000).toFixed(1)} mm (${at})`);
  return { clips: names.length, jointMm: +(joint * 1000).toFixed(2), vertexMm: +(vert * 1000).toFixed(2), at, problems };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pairs = [];
  const rev = opt('rev');
  if (rev) {
    const dir = opt('dir', 'public/assets/models');
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'manifest.json'), 'utf8'));
    for (const f of new Set(Object.values(man.keys).filter((e) => e.kind === 'skinned').map((e) => e.file))) {
      pairs.push([f, execFileSync('git', ['-C', ROOT, 'show', `${rev}:${dir}/${f}`], { maxBuffer: 1 << 26 }), fs.readFileSync(path.join(ROOT, dir, f))]);
    }
  } else pairs.push([argv[1], fs.readFileSync(argv[0]), fs.readFileSync(argv[1])]);
  let bad = 0;
  for (const [f, a, b] of pairs) {
    const r = await compare(a, b);
    if (r.problems.length) bad++;
    console.log(`${r.problems.length ? 'FAIL' : 'ok  '} ${f} ${a.length} -> ${b.length} bytes, ${r.clips} clips, joints ${r.jointMm} mm, vertices ${r.vertexMm} mm (${r.at})${r.problems.map((p) => `\n     ${p}`).join('')}`);
  }
  if (bad) process.exitCode = 1;
}
