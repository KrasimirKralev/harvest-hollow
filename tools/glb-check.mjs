// What a GLB carries that nothing in it uses (v2, slick audit S7: 71 % of a farmer's data blocks were animation keys of
// clips the build had thrown away). Reads the GLB's JSON only, no asset tools: tools/inspect-models.mjs --gate and
// test/v2-art.assets.test.js run it over every shipped model.
import fs from 'node:fs';

/** The JSON chunk of a GLB (a Buffer or a path). */
export function glbJson(src) {
  const buf = Buffer.isBuffer(src) ? src : fs.readFileSync(src);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
  return JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
}

/** { accessors, orphans: [index], meshes: [index of a mesh no node draws] } */
export function deadWeight(j) {
  const used = new Set();
  const use = (i) => { if (i !== undefined && i !== null) used.add(i); };
  const drawn = new Set((j.nodes || []).map((n) => n.mesh).filter((m) => m !== undefined));
  (j.meshes || []).forEach((m, mi) => {
    if (!drawn.has(mi)) return;
    for (const p of m.primitives) {
      Object.values(p.attributes).forEach(use);
      use(p.indices);
      for (const t of p.targets || []) Object.values(t).forEach(use);
    }
  });
  for (const s of j.skins || []) use(s.inverseBindMatrices);
  for (const a of j.animations || []) {
    for (const s of new Set(a.channels.map((c) => c.sampler))) { use(a.samplers[s].input); use(a.samplers[s].output); }
  }
  return { accessors: (j.accessors || []).length, orphans: (j.accessors || []).map((_, i) => i).filter((i) => !used.has(i)),
    meshes: (j.meshes || []).map((_, i) => i).filter((i) => !drawn.has(i)) };
}
